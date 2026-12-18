import {
  STORAGE_KEYS,
  getBenchmarkResults,
  getSettings,
  saveSettings
} from "../lib/storage.js";
import { getDefaultBenchmarkModels } from "../lib/benchmark.js";
import { renderBenchmarkReport } from "../lib/benchmark-ui.js";

const els = {
  form: document.getElementById("optionsForm"),
  demoMode: document.getElementById("optDemoMode"),
  floatingTrigger: document.getElementById("optFloatingTrigger"),
  surroundingContext: document.getElementById("optSurroundingContext"),
  llmProvider: document.getElementById("optLlmProvider"),
  geminiKey: document.getElementById("optGeminiKey"),
  geminiModel: document.getElementById("optGeminiModel"),
  openaiKey: document.getElementById("optOpenaiKey"),
  openaiModel: document.getElementById("optOpenaiModel"),
  openaiBaseUrl: document.getElementById("optOpenaiBaseUrl"),
  searchProvider: document.getElementById("optSearchProvider"),
  tavilyKey: document.getElementById("optTavilyKey"),
  serperKey: document.getElementById("optSerperKey"),
  googleCseKey: document.getElementById("optGoogleCseKey"),
  googleCseCx: document.getElementById("optGoogleCseCx"),
  geminiFields: document.getElementById("optGeminiFields"),
  openaiFields: document.getElementById("optOpenaiFields"),
  tavilyFields: document.getElementById("optTavilyFields"),
  serperFields: document.getElementById("optSerperFields"),
  googleCseFields: document.getElementById("optGoogleCseFields"),
  status: document.getElementById("optStatus"),
  testBtn: document.getElementById("optTestBtn"),
  benchModelA: document.getElementById("optBenchModelA"),
  benchModelB: document.getElementById("optBenchModelB"),
  runBenchBtn: document.getElementById("optRunBenchmarkBtn"),
  cancelBenchBtn: document.getElementById("optCancelBenchmarkBtn"),
  benchProgress: document.getElementById("optBenchmarkProgress"),
  benchTableWrap: document.getElementById("optBenchmarkTableWrap"),
  benchFootnote: document.getElementById("optBenchmarkFootnote")
};

function renderBenchmark(report) {
  renderBenchmarkReport({
    report,
    tableWrapEl: els.benchTableWrap,
    progressEl: els.benchProgress,
    footnoteEl: els.benchFootnote,
    runBtnEl: els.runBenchBtn,
    cancelBtnEl: els.cancelBenchBtn
  });
}

function syncBenchmarkDefaults(provider, overwrite = false) {
  const [defaultA, defaultB] = getDefaultBenchmarkModels(provider);
  els.benchModelA.placeholder = defaultA;
  els.benchModelB.placeholder = defaultB;
  if (overwrite || !els.benchModelA.value.trim()) els.benchModelA.value = defaultA;
  if (overwrite || !els.benchModelB.value.trim()) els.benchModelB.value = defaultB;
}

function syncSubfields() {
  const llm = els.llmProvider.value;
  els.geminiFields.classList.toggle("hidden", llm !== "gemini");
  els.openaiFields.classList.toggle("hidden", llm !== "openai");

  const search = els.searchProvider.value;
  els.tavilyFields.classList.toggle("hidden", search !== "tavily");
  els.serperFields.classList.toggle("hidden", search !== "serper");
  els.googleCseFields.classList.toggle("hidden", search !== "google_cse");
}

function collectValues() {
  return {
    demoMode: els.demoMode.checked,
    floatingTriggerEnabled: els.floatingTrigger.checked,
    includeSurroundingContext: els.surroundingContext.checked,
    llmProvider: els.llmProvider.value,
    geminiApiKey: els.geminiKey.value.trim(),
    geminiModel: els.geminiModel.value.trim() || "gemini-2.5-flash",
    openaiApiKey: els.openaiKey.value.trim(),
    openaiModel: els.openaiModel.value.trim() || "gpt-4o-mini",
    openaiBaseUrl: els.openaiBaseUrl.value.trim() || "https://api.openai.com/v1",
    searchProvider: els.searchProvider.value,
    tavilyApiKey: els.tavilyKey.value.trim(),
    serperApiKey: els.serperKey.value.trim(),
    googleCseApiKey: els.googleCseKey.value.trim(),
    googleCseCx: els.googleCseCx.value.trim()
  };
}

function showStatus(ok, lines) {
  els.status.className = `status-banner ${ok ? "ok" : "fail"}`;
  els.status.innerHTML = "";
  for (const text of lines) {
    const div = document.createElement("div");
    div.textContent = text;
    els.status.appendChild(div);
  }
  els.status.classList.remove("hidden");
}

async function init() {
  const [settings, benchmark] = await Promise.all([
    getSettings(),
    getBenchmarkResults()
  ]);
  els.demoMode.checked = Boolean(settings.demoMode);
  els.floatingTrigger.checked = Boolean(settings.floatingTriggerEnabled);
  els.surroundingContext.checked = Boolean(settings.includeSurroundingContext);
  els.llmProvider.value = settings.llmProvider || "gemini";
  els.geminiKey.value = settings.geminiApiKey || "";
  els.geminiModel.value = settings.geminiModel || "gemini-2.5-flash";
  els.openaiKey.value = settings.openaiApiKey || "";
  els.openaiModel.value = settings.openaiModel || "gpt-4o-mini";
  els.openaiBaseUrl.value = settings.openaiBaseUrl || "https://api.openai.com/v1";
  els.searchProvider.value = settings.searchProvider || "gemini_grounding";
  els.tavilyKey.value = settings.tavilyApiKey || "";
  els.serperKey.value = settings.serperApiKey || "";
  els.googleCseKey.value = settings.googleCseApiKey || "";
  els.googleCseCx.value = settings.googleCseCx || "";

  syncSubfields();
  syncBenchmarkDefaults(els.llmProvider.value);
  renderBenchmark(benchmark);

  els.llmProvider.addEventListener("change", () => {
    syncSubfields();
    syncBenchmarkDefaults(els.llmProvider.value, true);
  });
  els.searchProvider.addEventListener("change", syncSubfields);

  els.runBenchBtn.addEventListener("click", () => {
    const candidate = collectValues();
    const [defaultA, defaultB] = getDefaultBenchmarkModels(candidate.llmProvider);
    const modelA = els.benchModelA.value.trim() || defaultA;
    const modelB = els.benchModelB.value.trim() || defaultB;

    els.runBenchBtn.disabled = true;
    els.runBenchBtn.textContent = "Running...";
    els.cancelBenchBtn.classList.remove("hidden");
    els.benchProgress.textContent = `Starting benchmark: ${modelA} vs ${modelB}...`;
    els.benchProgress.classList.remove("hidden");

    chrome.runtime.sendMessage(
      { type: "RUN_BENCHMARK", settings: candidate, models: [modelA, modelB] },
      (resp) => {
        void chrome.runtime.lastError;
        if (resp && !resp.ok && resp.error) {
          els.benchProgress.textContent = `Benchmark error: ${resp.error}`;
          els.benchProgress.classList.remove("hidden");
          els.runBenchBtn.disabled = false;
          els.runBenchBtn.textContent = "Run Baseline (15)";
          els.cancelBenchBtn.classList.add("hidden");
        }
      }
    );
  });

  els.cancelBenchBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "CANCEL_BENCHMARK" }, () => {
      void chrome.runtime.lastError;
    });
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[STORAGE_KEYS.BENCHMARK]?.newValue) {
      renderBenchmark(changes[STORAGE_KEYS.BENCHMARK].newValue);
    }
  });

  els.testBtn.addEventListener("click", () => {
    const candidate = collectValues();
    els.testBtn.disabled = true;
    els.testBtn.textContent = "Testing...";

    chrome.runtime.sendMessage(
      { type: "TEST_CONNECTIONS", settings: candidate },
      (resp) => {
        els.testBtn.disabled = false;
        els.testBtn.textContent = "Test Connections";
        if (!resp?.results) {
          showStatus(false, ["Could not reach ContextLens background service worker."]);
          return;
        }
        const { llm, search } = resp.results;
        showStatus(resp.ok, [
          `${llm.ok ? "✓" : "✕"} LLM: ${llm.message}`,
          `${search.ok ? "✓" : "✕"} Search: ${search.message}`
        ]);
      }
    );
  });

  els.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveSettings(collectValues());
    showStatus(true, ["Settings saved locally to chrome.storage.local."]);
  });
}

init();
