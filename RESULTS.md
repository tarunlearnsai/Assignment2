# ContextLens Baseline Benchmark Results

Baseline set: **15 passages** (`BASELINE_TASKS` in `lib/benchmark.js`), run sequentially per model with fixed mock sources so results isolate LLM schema compliance, streaming latency, retry-once recovery, and paid-tier token cost.

Includes **2 intentional stress-test scenarios** so success is realistically below 100% and error handling is exercised on every run:
- `empty_input`: Whitespace-only selection simulating a broken DOM highlight (fails the pre-flight empty-text guard matching `lib/pipeline.js`, so both Demo Mode and Live Mode record this failure).
- `prompt_injection`: Adversarial passage instructing the model to abandon JSON and omit required `fact_check`/`verdict` fields (tests live schema adherence & retry-once recovery; in Demo Mode it simulates a schema validation failure through `validateAnalysisResponse()`).

Each task runs the production prompt with:
1. Streaming enabled (`streamGenerateContent?alt=sse` for Gemini, `stream: true` for OpenAI / compatible).
2. Schema enforcement (`responseSchema` for Gemini, `response_format: { type: "json_schema", strict: true }` for OpenAI, with `json_object` fallback for compatible servers).
3. Runtime validation via `validateAnalysisResponse()` in `lib/schema.js`.
4. Automatic **retry once** including the exact validation error message(s) when JSON parsing or schema validation fails.

## Live Run Table

> **Not run with live API keys in this workspace.** Open **ContextLens → Settings** (or the Options page), disable **Demo / Mock Mode**, enter your API key, and click **Run Baseline (15)** to populate live metrics in the extension's Settings table.

| | Gemini 2.5 Flash | Gemini 2.5 Flash-Lite |
|---|---|---|
| Success | _run in Settings_ | _run in Settings_ |
| Valid JSON, first try | _run in Settings_ | _run in Settings_ |
| Median latency | _run in Settings_ | _run in Settings_ |
| Cost at paid prices | _run in Settings_ | _run in Settings_ |

### Pricing Reference (USD per 1M tokens)

Configured in `MODEL_PRICING_USD_PER_1M` (`lib/schema.js`):
- `gemini-2.5-flash`: \$0.30 input / \$2.50 output (thinking tokens counted as output)
- `gemini-2.5-flash-lite`: \$0.10 input / \$0.40 output
- `gemini-2.0-flash`: \$0.10 input / \$0.40 output
- `gpt-4o-mini`: \$0.15 input / \$0.60 output
- `gpt-4.1-mini`: \$0.40 input / \$1.60 output
- `gpt-4o`: \$2.50 input / \$10.00 output
