import { extractTopicTerms, generateMockAnalysis } from "./mock-data.js";
import {
  ANALYSIS_GEMINI_SCHEMA,
  ANALYSIS_JSON_SCHEMA,
  QUERY_PLAN_GEMINI_SCHEMA,
  QUERY_PLAN_JSON_SCHEMA,
  estimateCallCostUsd,
  validateAnalysisResponse,
  validateQueryPlan
} from "../schema.js";

function parseJsonSafe(rawText) {
  if (!rawText || typeof rawText !== "string") {
    throw new Error("Empty response from LLM provider.");
  }
  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch (innerErr) {
        throw new Error(`Invalid JSON syntax: ${innerErr.message}`);
      }
    }
    throw new Error(`LLM did not return valid JSON: ${err.message}`);
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 45000, externalSignal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException("Aborted", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const cleanup = () => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  };

  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      const err = new Error(`HTTP ${response.status}: ${errText.slice(0, 280) || response.statusText}`);
      err.status = response.status;
      throw err;
    }
    return { response, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}

/**
 * Consume a Server-Sent Events stream and yield parsed JSON objects from `data:` lines.
 */
async function readSseStream(response, onData) {
  if (!response.body) {
    const fallbackText = await response.text();
    if (fallbackText) {
      onData(JSON.parse(fallbackText));
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          onData(JSON.parse(payload));
        } catch {
          // Ignore malformed keep-alive or partial SSE frames.
        }
      }
    }

    const tail = (buffer + decoder.decode()).trim();
    if (tail.startsWith("data:")) {
      const payload = tail.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        try {
          onData(JSON.parse(payload));
        } catch {
          // Ignore trailing non-JSON fragment.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function nowMs() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

const GeminiLlmAdapter = {
  id: "gemini",
  name: "Google Gemini",
  getModel(settings) {
    return settings.geminiModel?.trim() || "gemini-2.5-flash";
  },
  async streamJson({
    systemPrompt,
    userPrompt,
    settings,
    geminiSchema = null,
    temperature = 0.25,
    onChunk = null,
    signal = null
  }) {
    const apiKey = settings.geminiApiKey?.trim();
    if (!apiKey) {
      throw new Error("Gemini API key is missing. Add it in Settings or enable Demo Mode.");
    }
    const model = this.getModel(settings);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

    const generationConfig = {
      temperature,
      responseMimeType: "application/json"
    };
    if (geminiSchema) {
      generationConfig.responseSchema = geminiSchema;
    }

    const { response, cleanup } = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }]
          },
          contents: [
            {
              role: "user",
              parts: [{ text: userPrompt }]
            }
          ],
          generationConfig
        })
      },
      60000,
      signal
    );

    let fullText = "";
    let inputTokens = 0;
    let outputTokens = 0;

    try {
      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("text/event-stream")) {
        await readSseStream(response, (chunk) => {
          const parts = chunk?.candidates?.[0]?.content?.parts || [];
          const delta = parts.map((p) => p.text || "").join("");
          if (delta) {
            fullText += delta;
            if (onChunk) onChunk(fullText, delta);
          }
          const usage = chunk?.usageMetadata;
          if (usage) {
            if (typeof usage.promptTokenCount === "number") {
              inputTokens = usage.promptTokenCount;
            }
            const candTokens = typeof usage.candidatesTokenCount === "number" ? usage.candidatesTokenCount : 0;
            const thoughtTokens = typeof usage.thoughtsTokenCount === "number" ? usage.thoughtsTokenCount : 0;
            if (candTokens + thoughtTokens > 0) {
              outputTokens = candTokens + thoughtTokens;
            }
          }
        });
      } else {
        const data = await response.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        fullText = parts.map((p) => p.text || "").join("");
        if (onChunk && fullText) onChunk(fullText, fullText);
        const usage = data?.usageMetadata;
        if (usage) {
          inputTokens = usage.promptTokenCount || 0;
          outputTokens = (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0);
        }
      }
    } finally {
      cleanup();
    }

    return {
      text: fullText,
      usage: { inputTokens, outputTokens },
      model
    };
  },
  async test(settings) {
    const res = await this.streamJson({
      systemPrompt: 'Respond strictly with JSON: {"ok": true}',
      userPrompt: "Ping",
      settings,
      geminiSchema: {
        type: "OBJECT",
        properties: { ok: { type: "BOOLEAN" } },
        required: ["ok"]
      },
      temperature: 0
    });
    const parsed = parseJsonSafe(res.text);
    if (parsed && parsed.ok !== undefined) {
      return `Gemini (${this.getModel(settings)}) connected with streaming & schema.`;
    }
    return "Gemini connection verified.";
  }
};

const OpenAiLlmAdapter = {
  id: "openai",
  name: "OpenAI / Compatible",
  getModel(settings) {
    return settings.openaiModel?.trim() || "gpt-4o-mini";
  },
  async streamJson({
    systemPrompt,
    userPrompt,
    settings,
    jsonSchema = null,
    schemaName = "contextlens_output",
    temperature = 0.25,
    onChunk = null,
    signal = null
  }) {
    const apiKey = settings.openaiApiKey?.trim();
    if (!apiKey) {
      throw new Error("OpenAI API key is missing. Add it in Settings or enable Demo Mode.");
    }
    const baseUrl = (settings.openaiBaseUrl?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
    const model = this.getModel(settings);

    const buildBody = (useSchema, includeUsage) => {
      const body = {
        model,
        temperature,
        stream: true,
        response_format: useSchema && jsonSchema
          ? {
              type: "json_schema",
              json_schema: {
                name: schemaName,
                strict: true,
                schema: jsonSchema
              }
            }
          : { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      };
      if (includeUsage) {
        body.stream_options = { include_usage: true };
      }
      return body;
    };

    const doRequest = (useSchema, includeUsage) =>
      fetchWithTimeout(
        `${baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify(buildBody(useSchema, includeUsage))
        },
        60000,
        signal
      );

    let result;
    try {
      result = await doRequest(Boolean(jsonSchema), true);
    } catch (err) {
      // Compatibility fallback for OpenAI-compatible servers rejecting json_schema or stream_options.
      if (err.status === 400) {
        result = await doRequest(false, false);
      } else {
        throw err;
      }
    }

    const { response, cleanup } = result;
    let fullText = "";
    let inputTokens = 0;
    let outputTokens = 0;

    try {
      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("text/event-stream")) {
        await readSseStream(response, (chunk) => {
          const delta = chunk?.choices?.[0]?.delta?.content || "";
          if (delta) {
            fullText += delta;
            if (onChunk) onChunk(fullText, delta);
          }
          if (chunk?.usage) {
            if (typeof chunk.usage.prompt_tokens === "number") {
              inputTokens = chunk.usage.prompt_tokens;
            }
            if (typeof chunk.usage.completion_tokens === "number") {
              outputTokens = chunk.usage.completion_tokens;
            }
          }
        });
      } else {
        const data = await response.json();
        fullText = data?.choices?.[0]?.message?.content || "";
        if (onChunk && fullText) onChunk(fullText, fullText);
        if (data?.usage) {
          inputTokens = data.usage.prompt_tokens || 0;
          outputTokens = data.usage.completion_tokens || 0;
        }
      }
    } finally {
      cleanup();
    }

    return {
      text: fullText,
      usage: { inputTokens, outputTokens },
      model
    };
  },
  async test(settings) {
    await this.streamJson({
      systemPrompt: 'Return valid JSON: {"ok": true}',
      userPrompt: "Ping",
      settings,
      jsonSchema: {
        type: "object",
        additionalProperties: false,
        properties: { ok: { type: "boolean" } },
        required: ["ok"]
      },
      schemaName: "ping_response",
      temperature: 0
    });
    return `OpenAI-compatible (${this.getModel(settings)}) connected with streaming & schema.`;
  }
};

export const LLM_ADAPTERS = {
  gemini: GeminiLlmAdapter,
  openai: OpenAiLlmAdapter
};

function buildRetryPrompt({ originalUserPrompt, previousText, errors }) {
  const errorBullets = errors.map((e, i) => `${i + 1}. ${e}`).join("\n");
  const clippedPrev = (previousText || "").slice(0, 3500);
  return `${originalUserPrompt}

---
VALIDATION FAILED ON YOUR PREVIOUS REPLY.
Fix ALL of the following errors and return ONLY a valid JSON object matching the required schema:
${errorBullets}

Previous invalid reply (for reference):
${clippedPrev}`;
}

/**
 * Call an LLM adapter with streaming + JSON schema enforcement + runtime validation.
 * When parsing or schema validation fails, retries ONCE and includes the exact error messages.
 */
export async function completeValidatedJson({
  adapter,
  systemPrompt,
  userPrompt,
  settings,
  geminiSchema = null,
  jsonSchema = null,
  schemaName = "contextlens_output",
  validator,
  temperature = 0.25,
  onStreamChunk = null,
  onRetry = null,
  signal = null
}) {
  const startedAt = nowMs();
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let firstErrors = [];
  let lastText = "";
  let model = adapter.getModel(settings);

  const runAttempt = async (attemptNumber, promptText) => {
    const res = await adapter.streamJson({
      systemPrompt,
      userPrompt: promptText,
      settings,
      geminiSchema,
      jsonSchema,
      schemaName,
      temperature,
      signal,
      onChunk: onStreamChunk
        ? (fullText, delta) => onStreamChunk(fullText, delta, { attempt: attemptNumber })
        : null
    });
    model = res.model || model;
    totalInputTokens += res.usage?.inputTokens || 0;
    totalOutputTokens += res.usage?.outputTokens || 0;
    lastText = res.text || "";

    let parsed;
    try {
      parsed = parseJsonSafe(lastText);
    } catch (parseErr) {
      return { ok: false, errors: [parseErr.message], data: null };
    }

    const validation = validator(parsed);
    if (!validation.ok) {
      return { ok: false, errors: validation.errors, data: parsed };
    }
    return { ok: true, errors: [], data: parsed };
  };

  // Attempt 1
  const attempt1 = await runAttempt(1, userPrompt);
  if (attempt1.ok) {
    const latencyMs = Math.round(nowMs() - startedAt);
    const cost = estimateCallCostUsd(model, totalInputTokens, totalOutputTokens);
    return {
      data: attempt1.data,
      telemetry: {
        model,
        validFirstTry: true,
        retried: false,
        retrySucceeded: false,
        attempts: 1,
        validationErrors: [],
        latencyMs,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        costUsd: cost.usd,
        costKnown: cost.knownModel
      }
    };
  }

  // Attempt 2 (retry once with exact validation error message)
  firstErrors = attempt1.errors;
  if (onRetry) {
    onRetry({ attempt: 2, errors: firstErrors });
  }

  const retryPrompt = buildRetryPrompt({
    originalUserPrompt: userPrompt,
    previousText: lastText,
    errors: firstErrors
  });

  const attempt2 = await runAttempt(2, retryPrompt);
  const latencyMs = Math.round(nowMs() - startedAt);
  const cost = estimateCallCostUsd(model, totalInputTokens, totalOutputTokens);

  if (!attempt2.ok) {
    const err = new Error(
      `Schema validation failed after 2 attempts. Attempt 1: ${firstErrors.join("; ")} | Attempt 2: ${attempt2.errors.join("; ")}`
    );
    err.telemetry = {
      model,
      validFirstTry: false,
      retried: true,
      retrySucceeded: false,
      attempts: 2,
      validationErrors: attempt2.errors,
      firstAttemptErrors: firstErrors,
      latencyMs,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      costUsd: cost.usd,
      costKnown: cost.knownModel
    };
    throw err;
  }

  return {
    data: attempt2.data,
    telemetry: {
      model,
      validFirstTry: false,
      retried: true,
      retrySucceeded: true,
      attempts: 2,
      validationErrors: firstErrors,
      latencyMs,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      costUsd: cost.usd,
      costKnown: cost.knownModel
    }
  };
}

export function buildHeuristicQueries(selection, angle) {
  const terms = extractTopicTerms(selection?.text || "", 5);
  const core = terms.length > 0 ? terms.join(" ") : (selection?.text || "").slice(0, 80);
  const angleHint = angle ? ` ${angle}` : "";
  return {
    supporting: `${core} recent data evidence research${angleHint}`.trim(),
    contrasting: `${core} criticism counterargument limitations trade-offs`.trim(),
    factCheck: `${core} fact check primary source verification`.trim()
  };
}

export async function planSearchQueries({ selection, angle, settings, signal = null }) {
  const fallback = buildHeuristicQueries(selection, angle);
  if (settings.demoMode) {
    return fallback;
  }

  const adapter = LLM_ADAPTERS[settings.llmProvider] || GeminiLlmAdapter;
  try {
    const systemPrompt =
      'You are a research query planner. Return JSON matching the schema with 3 concise web search queries tailored to verify and contextualize the highlighted quote. Keep each query under 12 words.';
    const userPrompt = [
      `Highlighted text: "${selection.text}"`,
      selection.surroundingContext ? `Surrounding context: "${selection.surroundingContext}"` : "",
      selection.pageTitle ? `Page title: "${selection.pageTitle}"` : "",
      angle ? `User focus angle: "${angle}"` : ""
    ]
      .filter(Boolean)
      .join("\n");

    const { data } = await completeValidatedJson({
      adapter,
      systemPrompt,
      userPrompt,
      settings,
      geminiSchema: QUERY_PLAN_GEMINI_SCHEMA,
      jsonSchema: QUERY_PLAN_JSON_SCHEMA,
      schemaName: "query_plan",
      validator: validateQueryPlan,
      temperature: 0.2,
      signal
    });

    return {
      supporting: data.supporting.trim(),
      contrasting: data.contrasting.trim(),
      factCheck: data.factCheck.trim()
    };
  } catch {
    return fallback;
  }
}

const VALID_TYPES = new Set(["supporting", "contrasting", "fact_check", "implications"]);
const DEFAULT_BADGES = {
  supporting: "New Context / Backing",
  contrasting: "Contrasting View",
  fact_check: "Fact-Check Signal",
  implications: "Broader Implications"
};

function normalizeAnalysisPayload(raw, sources, providerName, telemetry = null) {
  const groups = Array.isArray(raw?.groups) ? raw.groups : [];
  const normalizedGroups = groups
    .map((g, idx) => {
      const type = VALID_TYPES.has(g.type) ? g.type : idx === 0 ? "supporting" : "implications";
      const indices = Array.isArray(g.sourceIndices) ? g.sourceIndices : [];
      const mappedSources = indices
        .map((i) => sources[i])
        .filter(Boolean);

      return {
        id: g.id || `${type}_${idx}`,
        type,
        badge: g.badge || DEFAULT_BADGES[type],
        title: g.title || DEFAULT_BADGES[type],
        verdict: type === "fact_check" ? g.verdict || "Mixed / Disputed" : undefined,
        confidence: g.confidence || "Medium",
        summary: g.summary || "",
        keyPoints: Array.isArray(g.keyPoints) ? g.keyPoints.filter(Boolean).slice(0, 5) : [],
        sources:
          mappedSources.length > 0
            ? mappedSources
            : sources.filter((s) => s.queryType === type).slice(0, 3)
      };
    })
    .filter((g) => g.summary || g.keyPoints.length > 0);

  const ideas = Array.isArray(raw?.ideas)
    ? raw.ideas
        .map((idea) => ({
          category: idea.category || "Follow-up Question",
          title: idea.title || "Explore deeper",
          description: idea.description || ""
        }))
        .filter((i) => i.title && i.description)
        .slice(0, 5)
    : [];

  return {
    providerUsed: providerName,
    overallSummary: raw?.overallSummary || "",
    groups: normalizedGroups,
    ideas,
    meta: telemetry || null
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function streamMockJson(mockResult, onStreamChunk) {
  const startedAt = nowMs();
  const payload = {
    overallSummary: mockResult.overallSummary,
    groups: mockResult.groups.map((g) => ({
      id: g.id,
      type: g.type,
      badge: g.badge,
      title: g.title,
      verdict: g.verdict ?? null,
      confidence: g.confidence,
      summary: g.summary,
      keyPoints: g.keyPoints,
      sourceIndices: []
    })),
    ideas: mockResult.ideas
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  if (onStreamChunk) {
    const chunkSize = 48;
    let emitted = "";
    for (let i = 0; i < jsonStr.length; i += chunkSize) {
      const delta = jsonStr.slice(i, i + chunkSize);
      emitted += delta;
      onStreamChunk(emitted, delta, { attempt: 1 });
      await sleep(22);
    }
  }

  const validation = validateAnalysisResponse(payload, 0);
  const latencyMs = Math.round(nowMs() - startedAt);
  return {
    ...mockResult,
    meta: {
      model: "demo-mock",
      validFirstTry: validation.ok,
      retried: false,
      retrySucceeded: false,
      attempts: 1,
      validationErrors: validation.errors,
      latencyMs,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      costKnown: true,
      demo: true
    }
  };
}

export async function synthesizeClusters({
  selection,
  angle,
  sources,
  settings,
  onStreamChunk = null,
  onRetry = null,
  signal = null
}) {
  if (settings.demoMode) {
    const mock = generateMockAnalysis({ selection, angle, sources });
    return streamMockJson(mock, onStreamChunk);
  }

  const adapter = LLM_ADAPTERS[settings.llmProvider] || GeminiLlmAdapter;

  const indexedSources = sources.map((s, idx) => ({
    index: idx,
    title: s.title,
    domain: s.domain,
    url: s.url,
    queryType: s.queryType,
    snippet: s.snippet
  }));

  const maxSourceIndex = Math.max(0, sources.length - 1);
  const systemPrompt = `You are ContextLens, an analytical research assistant.
Given a highlighted passage from a webpage and retrieved web search sources, cluster the findings into clear thematic groups, evaluate fact-check credibility, and synthesize 3-5 distinct actionable ideas/angles.

Strict schema rules:
- Return ONLY a JSON object matching the schema.
- Always include 3 to 6 groups, with AT LEAST: one "supporting", one "contrasting", and one "fact_check" group (optionally an "implications" group).
- On the "fact_check" group, "verdict" MUST be one of: "Supported", "Mixed / Disputed", "Unverified", "Misleading". On all other groups, set "verdict" to null.
- "confidence" MUST be one of: "High", "Medium", "Low".
- "keyPoints" MUST have 1 to 5 non-empty bullet strings per group.
- "sourceIndices" MUST contain ONLY valid integer indices in range 0..${maxSourceIndex} (or [] if no sources). Never invent URLs or out-of-range indices.
- "ideas" MUST contain 3 to 5 items; each "category" MUST be one of: "Counter-thesis", "Follow-up Question", "Discussion Angle", "Blind-spot Check".
- Keep writing crisp, scannable, neutral, and intellectually honest.`;

  const userPrompt = JSON.stringify(
    {
      selection: {
        text: selection.text,
        surroundingContext: selection.surroundingContext || "",
        pageTitle: selection.pageTitle || "",
        pageUrl: selection.pageUrl || ""
      },
      requestedAngle: angle || null,
      sources: indexedSources
    },
    null,
    2
  );

  const { data, telemetry } = await completeValidatedJson({
    adapter,
    systemPrompt,
    userPrompt,
    settings,
    geminiSchema: ANALYSIS_GEMINI_SCHEMA,
    jsonSchema: ANALYSIS_JSON_SCHEMA,
    schemaName: "contextlens_analysis",
    validator: (parsed) => validateAnalysisResponse(parsed, sources.length),
    temperature: 0.25,
    onStreamChunk,
    onRetry,
    signal
  });

  return normalizeAnalysisPayload(data, sources, adapter.name, telemetry);
}

export async function testLlmConnection(settings) {
  if (settings.demoMode) {
    return "Demo Mode is active (using simulated streaming & schema validation).";
  }
  const adapter = LLM_ADAPTERS[settings.llmProvider];
  if (!adapter) {
    throw new Error(`Unknown LLM provider: ${settings.llmProvider}`);
  }
  return adapter.test(settings);
}
