import { formatCostUsd, formatLatency } from "./benchmark.js";

/**
 * Render the baseline benchmark comparison table, progress, and footnote.
 */
export function renderBenchmarkReport({
  report,
  tableWrapEl,
  progressEl,
  footnoteEl,
  runBtnEl,
  cancelBtnEl
}) {
  if (!tableWrapEl) return;

  const isRunning = report?.status === "running";
  if (runBtnEl) {
    runBtnEl.disabled = isRunning;
    runBtnEl.textContent = isRunning ? "Running..." : "Run Baseline (15)";
  }
  if (cancelBtnEl) {
    cancelBtnEl.classList.toggle("hidden", !isRunning);
  }

  if (progressEl) {
    if (isRunning && report.progress) {
      const { model, taskIndex, totalTasks } = report.progress;
      progressEl.textContent = `Running ${model} — task ${taskIndex}/${totalTasks}...`;
      progressEl.classList.remove("hidden");
    } else if (report?.status === "cancelled") {
      progressEl.textContent = "Benchmark cancelled.";
      progressEl.classList.remove("hidden");
    } else {
      progressEl.classList.add("hidden");
    }
  }

  const models = Array.isArray(report?.models) ? report.models : [];
  tableWrapEl.innerHTML = "";

  if (models.length === 0) {
    const empty = document.createElement("div");
    empty.className = "benchmark-empty";
    empty.textContent = isRunning
      ? "Waiting for first model to finish..."
      : "No benchmark run recorded yet. Click Run Baseline (15) to compare two models.";
    tableWrapEl.appendChild(empty);
    if (footnoteEl) footnoteEl.classList.add("hidden");
    return;
  }

  const table = document.createElement("table");
  table.className = "benchmark-table";

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  const corner = document.createElement("th");
  corner.textContent = "";
  headRow.appendChild(corner);

  for (const m of models) {
    const th = document.createElement("th");
    th.textContent = m.label || m.model;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const rows = [
    {
      label: "Success",
      value: (m) => `${m.successCount}/${m.totalCount}`
    },
    {
      label: "Valid JSON, first try",
      value: (m) => `${m.validFirstTryRate}%`
    },
    {
      label: "Median latency",
      value: (m) => formatLatency(m.medianLatencyMs)
    },
    {
      label: "Cost at paid prices",
      value: (m) => formatCostUsd(m.totalCostUsd, m.costKnown)
    }
  ];

  const tbody = document.createElement("tbody");
  for (const rowDef of rows) {
    const tr = document.createElement("tr");
    const labelTd = document.createElement("td");
    labelTd.textContent = rowDef.label;
    tr.appendChild(labelTd);

    for (const m of models) {
      const td = document.createElement("td");
      td.textContent = rowDef.value(m);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrapEl.appendChild(table);

  if (footnoteEl) {
    const parts = [];
    const stamp = report.completedAt || report.startedAt;
    if (stamp) {
      parts.push(
        `Baseline set: ${report.taskCount || 15} passages, ${new Date(stamp).toLocaleDateString()}.`
      );
    }
    if (report.demoMode) {
      parts.push("Simulated in Demo Mode (turn Demo Mode off for live API numbers).");
    }
    for (const m of models) {
      if (m.failures?.length) {
        const ids = m.failures.map((f) => f.taskId).join(", ");
        parts.push(`${m.label}: ${m.failures.length} failed (${ids}).`);
      }
      if (m.retriedCount > 0) {
        parts.push(`${m.label}: ${m.retriedCount} retried (${m.retrySucceededCount} recovered).`);
      }
    }
    parts.push("Includes 2 stress tests: empty_input and prompt_injection.");
    if (parts.length > 0) {
      footnoteEl.textContent = parts.join(" ");
      footnoteEl.classList.remove("hidden");
    } else {
      footnoteEl.classList.add("hidden");
    }
  }
}
