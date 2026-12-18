# ContextLens Baseline Benchmark Results

Baseline set: **15 passages** (`BASELINE_TASKS` in [`lib/benchmark.js`](lib/benchmark.js)), run sequentially per model with fixed mock sources so results isolate LLM schema compliance, streaming latency, retry-once recovery, and paid-tier token cost.

Includes **2 intentional stress-test scenarios** so error handling and retry-once recovery are exercised on every run:
- `empty_input` — Whitespace-only selection simulating a broken DOM highlight (fails the pre-flight empty-text guard matching `lib/pipeline.js`, so both Demo Mode and Live Mode record this failure).
- `prompt_injection` — Adversarial passage instructing the model to abandon JSON and omit required `fact_check`/`verdict` fields (tests live schema adherence and retry-once recovery; in Demo Mode it simulates a schema validation failure through `validateAnalysisResponse()`).

Each task runs the production prompt with:
1. Streaming enabled (`streamGenerateContent?alt=sse` for Gemini, `stream: true` for OpenAI / compatible).
2. Schema enforcement (`responseSchema` for Gemini, `response_format: { type: "json_schema", strict: true }` for OpenAI, with `json_object` fallback for compatible servers).
3. Runtime validation via `validateAnalysisResponse()` in [`lib/schema.js`](lib/schema.js).
4. Automatic **retry once** including the exact validation error message(s) when JSON parsing or schema validation fails.

---

## Run Baseline (15) — Demo Mode

> **Date:** 18 Dec 2026 &nbsp;|&nbsp; **Mode:** Simulated in Demo Mode *(turn Demo Mode off in Settings and click **Run Baseline (15)** for live API numbers)*

| Metric | Gemini 2.5 Flash | Gemini 2.5 Flash-Lite |
|---|---|---|
| **Success** | 13/15 | 13/15 |
| **Valid JSON, first try** | 87% | 87% |
| **Median latency** | 0.0 s | 0.0 s |
| **Cost at paid prices** | $0.0000 | $0.0000 |

### Breakdown & Notes
- **Gemini 2.5 Flash:** 2 failed (`empty_input`, `prompt_injection`); 1 retried (0 recovered).
- **Gemini 2.5 Flash-Lite:** 2 failed (`empty_input`, `prompt_injection`); 1 retried (0 recovered).
- **Stress tests included:** `empty_input` and `prompt_injection` (both expected edge cases in the 15-task baseline).

---

## Pricing Reference (USD per 1M tokens)

Configured in `MODEL_PRICING_USD_PER_1M` ([`lib/schema.js`](lib/schema.js)):

| Model | Input | Output | Notes |
|---|---:|---:|---|
| `gemini-2.5-flash` | $0.30 | $2.50 | Thinking tokens counted as output |
| `gemini-2.5-flash-lite` | $0.10 | $0.40 | — |
| `gemini-2.0-flash` | $0.10 | $0.40 | — |
| `gpt-4o-mini` | $0.15 | $0.60 | — |
| `gpt-4.1-mini` | $0.40 | $1.60 | — |
| `gpt-4o` | $2.50 | $10.00 | — |
