// @ts-check
// Webview UI — consume SessionReport ผ่าน postMessage เท่านั้น (ห้ามอ่าน .jsonl เอง)
// uPlot โหลดเป็น global `uPlot` (vendor iife)
(function () {
  const vscode = acquireVsCodeApi();

  /** @type {any} */
  let plot = null;
  /** @type {import('../src/core/types').SessionReport | null} */
  let lastReport = null;

  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

  // ---- helpers ----
  const fmt = (n) => Math.round(n).toLocaleString();
  const cssVar = (name, fallback) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  };
  function severity(pct) {
    if (pct >= 90) return "error";
    if (pct >= 75) return "warn";
    return "";
  }

  // ---- pixel sprite (วาดเอง · 2 เฟรมเดินขยับ · สีตาม severity) ----
  // 11x8 bitmap (1 = pixel) — สไตล์ retro invader (งานเราเอง)
  const SPRITE_A = [
    "00100000100",
    "00010001000",
    "00111111100",
    "01101110110",
    "11111111111",
    "10111111101",
    "10100000101",
    "00011011000",
  ];
  const SPRITE_B = [
    "00100000100",
    "10010001001",
    "10111111101",
    "11101110111",
    "11111111111",
    "01111111110",
    "00100000100",
    "01000000010",
  ];
  let spriteFrame = 0;
  function drawSprite(rows) {
    const el = $("sprite");
    if (!el) return;
    el.innerHTML = rows
      .map((r) => Array.from(r).map((c) => '<i class="' + (c === "1" ? "on" : "") + '"></i>').join(""))
      .join("");
  }
  function setSpriteMood(report) {
    const el = $("sprite");
    if (!el) return;
    el.className = "sprite " + (report ? severity(report.current.percent) : "");
  }
  function startSprite() {
    drawSprite(SPRITE_A);
    setInterval(() => {
      spriteFrame ^= 1;
      drawSprite(spriteFrame ? SPRITE_B : SPRITE_A);
    }, 480); // สลับเฟรม → เดินขยับ
  }

  // ---- gauge ----
  function renderGauge(report) {
    const c = report.current;
    const sev = severity(c.percent);
    $("model").textContent = c.model || "—";
    $("session").textContent = report.title || (report.sessionId ? "· " + report.sessionId.slice(0, 8) : "");

    // estimated = เพิ่ง compact ยังไม่มีเทิร์นใหม่ (core ใช้ postTokens จาก compactMetadata)
    // → ใส่ ~ นำหน้าให้รู้ว่าเป็นค่าประมาณ
    const approx = c.estimated ? "~" : "";

    const pct = $("pct");
    pct.textContent = approx + c.percent.toFixed(1) + "%";
    pct.className = "gauge-pct " + sev;

    const bar = $("bar");
    bar.style.width = Math.min(100, Math.max(0, c.percent)) + "%";
    bar.className = "bar " + sev;

    $("gaugeSub").textContent = approx + fmt(c.occupancy) + " / " + fmt(c.window) + " tokens" +
      (c.estimated ? " (ประมาณหลัง compact)" : "");
    $("peak").textContent = fmt(report.peak);
    $("turns").textContent = String(report.timeline.length);
    $("ncompact").textContent = String(report.compactions.length);
    $("nsub").textContent = String(report.subagents.length);
  }

  // ---- chart (uPlot) ----
  function compactionPlugin(report) {
    // วาดเส้นแนวตั้ง (dashed) ที่ตำแหน่ง turnIndex ของแต่ละ compaction
    return {
      hooks: {
        draw: (u) => {
          if (!report.compactions.length) return;
          const ctx = u.ctx;
          const color = cssVar("--vscode-charts-red", "#f14c4c");
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          for (const ev of report.compactions) {
            const xVal = ev.turnIndex;
            // จำกัดให้อยู่ในช่วงข้อมูลที่ plot
            if (xVal < u.scales.x.min || xVal > u.scales.x.max) continue;
            const xPos = Math.round(u.valToPos(xVal, "x", true));
            ctx.beginPath();
            ctx.moveTo(xPos, u.bbox.top);
            ctx.lineTo(xPos, u.bbox.top + u.bbox.height);
            ctx.stroke();
          }
          ctx.restore();
        },
      },
    };
  }

  function buildPlotData(report) {
    const xs = report.timeline.map((p) => p.turn);
    const ys = report.timeline.map((p) => p.occupancy);
    return [xs, ys];
  }

  function compactionAt(report, turn) {
    return report.compactions.find((e) => e.turnIndex === turn);
  }

  function makeOpts(report, width) {
    const fg = cssVar("--vscode-foreground", "#ccc");
    const grid = cssVar("--vscode-panel-border", "rgba(128,128,128,.25)");
    const line = cssVar("--vscode-charts-blue", "#3794ff");
    const fill = line + "33"; // semi-transparent area

    return {
      width: width,
      height: 240,
      // theme-aware text/axis colors
      axes: [
        { stroke: fg, grid: { stroke: grid }, ticks: { stroke: grid }, label: "turn", labelSize: 24, labelFont: "11px var(--vscode-font-family)" },
        {
          stroke: fg,
          grid: { stroke: grid },
          ticks: { stroke: grid },
          size: 60,
          values: (u, splits) => splits.map((v) => (v >= 1000 ? (v / 1000).toFixed(0) + "k" : String(v))),
        },
      ],
      legend: { show: true },
      cursor: { points: { size: 6 } },
      scales: { x: { time: false } },
      series: [
        {
          label: "turn",
          value: (u, v) => {
            if (v == null) return "—";
            const ev = compactionAt(report, v);
            const pt = report.timeline.find((p) => p.turn === v);
            let s = "turn " + v;
            if (pt) s += " · " + new Date(pt.ts).toLocaleTimeString();
            if (ev) s += "  ⟐ COMPACT (" + ev.trigger + "): " + fmt(ev.preTokens) + "→" + fmt(ev.postTokens);
            return s;
          },
        },
        {
          label: "occupancy",
          stroke: line,
          width: 1.5,
          fill: fill,
          points: { show: true, size: 4, stroke: line },
          value: (u, v) => (v == null ? "—" : fmt(v) + " tok"),
        },
      ],
      plugins: [compactionPlugin(report)],
    };
  }

  function renderChart(report) {
    const wrap = $("chartWrap");
    const empty = $("chartEmpty");
    const chartEl = $("chart");
    const hasData = report.timeline.length >= 1;

    empty.hidden = hasData;
    chartEl.style.display = hasData ? "" : "none";

    if (!hasData) {
      if (plot) { plot.destroy(); plot = null; }
      return;
    }

    const width = Math.max(240, wrap.clientWidth || chartEl.clientWidth || 600);
    const data = buildPlotData(report);

    // rebuild plot ทุกครั้งเพื่อให้ series.value closure อ้าง report ใหม่ + theme refresh
    if (plot) { plot.destroy(); plot = null; }
    plot = new uPlot(makeOpts(report, width), data, chartEl);
  }

  // ---- subagents ----
  function renderSubagents(report) {
    const host = $("subs");
    if (!report.subagents.length) {
      host.innerHTML = '<div class="empty">ไม่มี subagent</div>';
      return;
    }
    host.innerHTML = "";
    for (const s of report.subagents) {
      const sev = severity(s.percent);
      const row = document.createElement("div");
      row.className = "sub";

      const name = document.createElement("div");
      name.className = "sub-name";
      name.innerHTML = '<span class="tree">└─ </span>' + escapeHtml(s.agentType) +
        ' <span class="sub-model">' + escapeHtml(s.model) + "</span>";

      const figs = document.createElement("div");
      figs.className = "sub-figs";
      figs.innerHTML = '<span class="sub-pct ' + sev + '">' + s.percent.toFixed(1) + "%</span><br>" +
        '<span style="color:var(--muted)">' + fmt(s.occupancy) + " / " + fmt(s.window) + "</span>";

      row.appendChild(name);
      row.appendChild(figs);

      if (s.description) {
        const desc = document.createElement("div");
        desc.className = "sub-desc";
        desc.textContent = s.description;
        row.appendChild(desc);
      }

      const track = document.createElement("div");
      track.className = "sub-track track";
      const bar = document.createElement("div");
      bar.className = "bar " + sev;
      bar.style.width = Math.min(100, Math.max(0, s.percent)) + "%";
      track.appendChild(bar);
      row.appendChild(track);

      host.appendChild(row);
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---- render all ----
  function render(report) {
    lastReport = report;
    setSpriteMood(report);
    renderGauge(report);
    renderChart(report);
    renderSubagents(report);
  }

  // ---- live update ----
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.type !== "report" || !m.report) return;
    render(m.report);
  });

  // responsive: redraw chart on resize (debounced)
  let rT;
  window.addEventListener("resize", () => {
    clearTimeout(rT);
    rT = setTimeout(() => { if (lastReport) renderChart(lastReport); }, 150);
  });

  // เริ่ม sprite animation
  startSprite();

  // ขอ report แรก เผื่อ host ยังไม่ post (host ก็ post on open อยู่แล้ว — idempotent)
  vscode.postMessage({ type: "ready" });
})();
