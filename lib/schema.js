/**
 * Shared JSON schemas, strict runtime validators, and paid-tier pricing table
 * for ContextLens LLM outputs.
 */

export const VALID_GROUP_TYPES = ["supporting", "contrasting", "fact_check", "implications"];
export const VALID_CONFIDENCE = ["High", "Medium", "Low"];
export const VALID_VERDICTS = ["Supported", "Mixed / Disputed", "Unverified", "Misleading"];
export const VALID_IDEA_CATEGORIES = [
  "Counter-thesis",
  "Follow-up Question",
  "Discussion Angle",
  "Blind-spot Check"
];

/**
 * Gemini responseSchema (OpenAPI 3.0 subset with uppercase type names).
 */
export const QUERY_PLAN_GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: {
    supporting: { type: "STRING", description: "Concise web search query for supporting context/data (<12 words)" },
    contrasting: { type: "STRING", description: "Concise web search query for counterarguments/limitations (<12 words)" },
    factCheck: { type: "STRING", description: "Concise web search query for verification/primary sources (<12 words)" }
  },
  required: ["supporting", "contrasting", "factCheck"]
};

export const ANALYSIS_GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: {
    overallSummary: {
      type: "STRING",
      description: "1-2 sentence executive takeaway grounded in sources"
    },
    groups: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          type: { type: "STRING", enum: VALID_GROUP_TYPES },
          badge: { type: "STRING" },
          title: { type: "STRING" },
          verdict: {
            type: "STRING",
            enum: VALID_VERDICTS,
            nullable: true,
            description: "Required when type is fact_check; null otherwise"
          },
          confidence: { type: "STRING", enum: VALID_CONFIDENCE },
          summary: { type: "STRING" },
          keyPoints: {
            type: "ARRAY",
            items: { type: "STRING" }
          },
          sourceIndices: {
            type: "ARRAY",
            items: { type: "INTEGER" }
          }
        },
        required: [
          "id",
          "type",
          "badge",
          "title",
          "confidence",
          "summary",
          "keyPoints",
          "sourceIndices"
        ]
      }
    },
    ideas: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          category: { type: "STRING", enum: VALID_IDEA_CATEGORIES },
          title: { type: "STRING" },
          description: { type: "STRING" }
        },
        required: ["category", "title", "description"]
      }
    }
  },
  required: ["overallSummary", "groups", "ideas"]
};

/**
 * Standard JSON Schema (used for OpenAI / OpenAI-compatible json_schema mode).
 */
export const QUERY_PLAN_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    supporting: { type: "string" },
    contrasting: { type: "string" },
    factCheck: { type: "string" }
  },
  required: ["supporting", "contrasting", "factCheck"]
};

export const ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    overallSummary: { type: "string" },
    groups: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          type: { type: "string", enum: VALID_GROUP_TYPES },
          badge: { type: "string" },
          title: { type: "string" },
          verdict: {
            type: ["string", "null"],
            enum: [...VALID_VERDICTS, null]
          },
          confidence: { type: "string", enum: VALID_CONFIDENCE },
          summary: { type: "string" },
          keyPoints: {
            type: "array",
            items: { type: "string" }
          },
          sourceIndices: {
            type: "array",
            items: { type: "integer" }
          }
        },
        required: [
          "id",
          "type",
          "badge",
          "title",
          "verdict",
          "confidence",
          "summary",
          "keyPoints",
          "sourceIndices"
        ]
      }
    },
    ideas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          category: { type: "string", enum: VALID_IDEA_CATEGORIES },
          title: { type: "string" },
          description: { type: "string" }
        },
        required: ["category", "title", "description"]
      }
    }
  },
  required: ["overallSummary", "groups", "ideas"]
};

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Validate a query planner JSON payload.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateQueryPlan(data) {
  const errors = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: ["Root value must be a JSON object."] };
  }

  for (const field of ["supporting", "contrasting", "factCheck"]) {
    if (!isNonEmptyString(data[field])) {
      errors.push(`"${field}" must be a non-empty string.`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Validate an analysis cluster JSON payload against schema & source bounds.
 * @param {any} data
 * @param {number} sourceCount Number of provided sources for index bounds checking.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateAnalysisResponse(data, sourceCount = 0) {
  const errors = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: ["Root value must be a JSON object."] };
  }

  if (!isNonEmptyString(data.overallSummary)) {
    errors.push('"overallSummary" must be a non-empty string.');
  }

  if (!Array.isArray(data.groups)) {
    errors.push('"groups" must be an array.');
  } else {
    if (data.groups.length < 3 || data.groups.length > 6) {
      errors.push(`"groups" must contain 3 to 6 items (got ${data.groups.length}).`);
    }

    const seenTypes = new Set();

    data.groups.forEach((group, idx) => {
      const path = `groups[${idx}]`;
      if (!group || typeof group !== "object" || Array.isArray(group)) {
        errors.push(`${path} must be an object.`);
        return;
      }

      if (!isNonEmptyString(group.id)) {
        errors.push(`${path}.id must be a non-empty string.`);
      }

      if (!VALID_GROUP_TYPES.includes(group.type)) {
        errors.push(
          `${path}.type must be one of ${VALID_GROUP_TYPES.join(", ")} (got ${JSON.stringify(group.type)}).`
        );
      } else {
        seenTypes.add(group.type);
      }

      if (!isNonEmptyString(group.badge)) {
        errors.push(`${path}.badge must be a non-empty string.`);
      }

      if (!isNonEmptyString(group.title)) {
        errors.push(`${path}.title must be a non-empty string.`);
      }

      if (!VALID_CONFIDENCE.includes(group.confidence)) {
        errors.push(
          `${path}.confidence must be one of ${VALID_CONFIDENCE.join(", ")} (got ${JSON.stringify(group.confidence)}).`
        );
      }

      if (group.type === "fact_check") {
        if (!VALID_VERDICTS.includes(group.verdict)) {
          errors.push(
            `${path}.verdict is required for fact_check and must be one of ${VALID_VERDICTS.join(", ")} (got ${JSON.stringify(group.verdict)}).`
          );
        }
      } else if (group.verdict !== undefined && group.verdict !== null && !VALID_VERDICTS.includes(group.verdict)) {
        errors.push(
          `${path}.verdict must be null or one of ${VALID_VERDICTS.join(", ")} (got ${JSON.stringify(group.verdict)}).`
        );
      }

      if (!isNonEmptyString(group.summary)) {
        errors.push(`${path}.summary must be a non-empty string.`);
      }

      if (!Array.isArray(group.keyPoints) || group.keyPoints.length < 1 || group.keyPoints.length > 5) {
        errors.push(
          `${path}.keyPoints must be an array of 1 to 5 non-empty strings (got ${Array.isArray(group.keyPoints) ? group.keyPoints.length : typeof group.keyPoints}).`
        );
      } else {
        group.keyPoints.forEach((pt, pIdx) => {
          if (!isNonEmptyString(pt)) {
            errors.push(`${path}.keyPoints[${pIdx}] must be a non-empty string.`);
          }
        });
      }

      if (!Array.isArray(group.sourceIndices)) {
        errors.push(`${path}.sourceIndices must be an array of integers.`);
      } else {
        group.sourceIndices.forEach((srcIdx, sIdx) => {
          if (!Number.isInteger(srcIdx)) {
            errors.push(`${path}.sourceIndices[${sIdx}] must be an integer (got ${JSON.stringify(srcIdx)}).`);
          } else if (sourceCount > 0 && (srcIdx < 0 || srcIdx >= sourceCount)) {
            errors.push(
              `${path}.sourceIndices[${sIdx}] = ${srcIdx} is out of bounds (valid range: 0..${sourceCount - 1}).`
            );
          }
        });
      }
    });

    for (const requiredType of ["supporting", "contrasting", "fact_check"]) {
      if (!seenTypes.has(requiredType)) {
        errors.push(`"groups" must include at least one group with type "${requiredType}".`);
      }
    }
  }

  if (!Array.isArray(data.ideas)) {
    errors.push('"ideas" must be an array.');
  } else {
    if (data.ideas.length < 3 || data.ideas.length > 5) {
      errors.push(`"ideas" must contain 3 to 5 items (got ${data.ideas.length}).`);
    }

    data.ideas.forEach((idea, idx) => {
      const path = `ideas[${idx}]`;
      if (!idea || typeof idea !== "object" || Array.isArray(idea)) {
        errors.push(`${path} must be an object.`);
        return;
      }

      if (!VALID_IDEA_CATEGORIES.includes(idea.category)) {
        errors.push(
          `${path}.category must be one of ${VALID_IDEA_CATEGORIES.join(", ")} (got ${JSON.stringify(idea.category)}).`
        );
      }

      if (!isNonEmptyString(idea.title)) {
        errors.push(`${path}.title must be a non-empty string.`);
      }

      if (!isNonEmptyString(idea.description)) {
        errors.push(`${path}.description must be a non-empty string.`);
      }
    });
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Standard paid-tier token pricing (USD per 1M tokens).
 * Used to estimate benchmark & call cost.
 */
export const MODEL_PRICING_USD_PER_1M = {
  "gemini-2.5-flash": { input: 0.30, output: 2.50, label: "Gemini 2.5 Flash" },
  "gemini-2.5-flash-lite": { input: 0.10, output: 0.40, label: "Gemini 2.5 Flash-Lite" },
  "gemini-2.0-flash": { input: 0.10, output: 0.40, label: "Gemini 2.0 Flash" },
  "gemini-2.0-flash-lite": { input: 0.075, output: 0.30, label: "Gemini 2.0 Flash-Lite" },
  "gpt-4o-mini": { input: 0.15, output: 0.60, label: "GPT-4o mini" },
  "gpt-4.1-mini": { input: 0.40, output: 1.60, label: "GPT-4.1 mini" },
  "gpt-4.1-nano": { input: 0.10, output: 0.40, label: "GPT-4.1 nano" },
  "gpt-4o": { input: 2.50, output: 10.00, label: "GPT-4o" }
};

export function getModelLabel(modelId = "") {
  const key = modelId.trim().toLowerCase();
  if (MODEL_PRICING_USD_PER_1M[key]?.label) return MODEL_PRICING_USD_PER_1M[key].label;
  return modelId || "Model";
}

export function estimateCallCostUsd(modelId, inputTokens = 0, outputTokens = 0) {
  const key = (modelId || "").trim().toLowerCase();
  const pricing = MODEL_PRICING_USD_PER_1M[key];
  if (!pricing) {
    return { usd: null, knownModel: false };
  }
  const usd =
    (Math.max(0, inputTokens) / 1_000_000) * pricing.input +
    (Math.max(0, outputTokens) / 1_000_000) * pricing.output;
  return { usd, knownModel: true };
}

/**
 * Best-effort extraction of "overallSummary" from a partially streamed JSON string,
 * so users see readable text as tokens arrive before the JSON object closes.
 */
export function extractPartialOverallSummary(partialText = "") {
  const match = partialText.match(/"overallSummary"\s*:\s*"((?:\\.|[^"\\])*)/);
  if (!match) return "";
  const raw = match[1];
  try {
    // Handle incomplete escape sequence at the tail safely
    const safeRaw = raw.endsWith("\\") ? raw.slice(0, -1) : raw;
    return JSON.parse(`"${safeRaw}"`);
  } catch {
    return raw
      .replace(/\\n/g, "\n")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}
