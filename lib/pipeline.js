import { getSettings, setAnalysisState } from "./storage.js";
import { planSearchQueries, synthesizeClusters } from "./providers/llm-adapters.js";
import { runTargetedSearches } from "./providers/search-adapters.js";

let activeRunId = null;
let activeAbortController = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function createId() {
  return `cl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function runAnalysisPipeline(rawSelection, angle = "") {
  if (activeAbortController) {
    activeAbortController.abort();
  }
  const abortController = new AbortController();
  activeAbortController = abortController;

  const settings = await getSettings();
  const runId = createId();
  activeRunId = runId;

  const selection = {
    text: (rawSelection?.text || "").trim(),
    surroundingContext: settings.includeSurroundingContext
      ? (rawSelection?.surroundingContext || "").trim()
      : "",
    pageTitle: (rawSelection?.pageTitle || "").trim(),
    pageUrl: (rawSelection?.pageUrl || "").trim(),
    domain: rawSelection?.domain || getDomain(rawSelection?.pageUrl || "")
  };

  if (!selection.text) {
    await setAnalysisState({
      status: "error",
      stage: null,
      runId,
      selection,
      angle,
      streamingText: "",
      retryNotice: null,
      error: "No text was selected. Highlight a passage on the page and try again."
    });
    return;
  }

  let flushTimer = null;
  let pendingStreamText = "";
  let lastFlushAt = 0;

  const cancelPendingFlush = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const flushStreamText = () => {
    cancelPendingFlush();
    if (activeRunId !== runId) return;
    lastFlushAt = Date.now();
    const snapshot = pendingStreamText;
    setAnalysisState({
      runId,
      streamingText: snapshot
    }).catch(() => {});
  };

  const scheduleStreamUpdate = (fullText) => {
    if (activeRunId !== runId) return;
    pendingStreamText = fullText;
    const elapsed = Date.now() - lastFlushAt;
    if (elapsed >= 100) {
      flushStreamText();
    } else if (!flushTimer) {
      flushTimer = setTimeout(flushStreamText, 100 - elapsed);
    }
  };

  try {
    // Stage 1: Searching
    await setAnalysisState({
      status: "running",
      stage: "searching",
      runId,
      selection,
      angle,
      streamingText: "",
      retryNotice: null,
      result: null,
      error: null
    });

    const queries = await planSearchQueries({
      selection,
      angle,
      settings,
      signal: abortController.signal
    });
    if (activeRunId !== runId) return;

    const sources = await runTargetedSearches({ selection, queries, settings });
    if (activeRunId !== runId) return;

    if (settings.demoMode) {
      await sleep(320);
      if (activeRunId !== runId) return;
    }

    // Stage 2: Clustering
    await setAnalysisState({
      status: "running",
      stage: "clustering",
      runId
    });

    if (settings.demoMode) {
      await sleep(280);
      if (activeRunId !== runId) return;
    }

    // Stage 3: Summarizing & Generating Ideas (streaming + schema validation)
    await setAnalysisState({
      status: "running",
      stage: "summarizing",
      streamingText: "",
      retryNotice: null,
      runId
    });

    const result = await synthesizeClusters({
      selection,
      angle,
      sources,
      settings,
      signal: abortController.signal,
      onStreamChunk: (fullText) => {
        scheduleStreamUpdate(fullText);
      },
      onRetry: ({ attempt, errors }) => {
        if (activeRunId !== runId) return;
        cancelPendingFlush();
        pendingStreamText = "";
        setAnalysisState({
          runId,
          streamingText: "",
          retryNotice: { attempt, errors: (errors || []).slice(0, 4) }
        }).catch(() => {});
      }
    });

    cancelPendingFlush();
    if (activeRunId !== runId) return;

    await setAnalysisState({
      status: "done",
      stage: null,
      runId,
      selection,
      angle,
      streamingText: "",
      retryNotice: null,
      result: {
        ...result,
        id: runId,
        queries,
        sourceCount: sources.length,
        analyzedAt: Date.now()
      },
      error: null
    });
  } catch (err) {
    cancelPendingFlush();
    if (activeRunId !== runId || err?.name === "AbortError") return;
    await setAnalysisState({
      status: "error",
      stage: null,
      runId,
      selection,
      angle,
      streamingText: "",
      retryNotice: null,
      error: err?.message || "Unexpected error while analyzing selection."
    });
  } finally {
    if (activeAbortController === abortController) {
      activeAbortController = null;
    }
  }
}
