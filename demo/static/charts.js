// Gráficos SVG sin librerías: barras finas, extremos redondeados de 4px anclados a la base, grid recesivo y tooltip.
const NS = "http://www.w3.org/2000/svg";
const tip = () => document.getElementById("tip");

export function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

export function showTip(event, title, rows) {
  const t = tip();
  t.innerHTML = `<div class="h">${title}</div>` + rows.map(([k, v, color]) =>
    `<div class="r"><span>${color ? `<i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${color};margin-right:6px"></i>` : ""}${k}</span><b>${v}</b></div>`).join("");
  t.style.display = "block";
  const x = Math.min(event.clientX + 14, window.innerWidth - t.offsetWidth - 10);
  const y = Math.min(event.clientY + 14, window.innerHeight - t.offsetHeight - 10);
  t.style.left = `${x}px`; t.style.top = `${y}px`;
}
export function hideTip() { tip().style.display = "none"; }

// barra con el extremo de datos redondeado (4px) y la base recta
function barPath(x, y, w, h, horizontal) {
  const r = Math.min(4, horizontal ? h / 2 : w / 2, horizontal ? w : h);
  if (w <= 0 || h <= 0) return "";
  if (horizontal) return `M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z`;
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function niceMax(v) {
  if (!v || v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

export function legend(container, series) {
  container.innerHTML = series.map(s => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join("");
}

/** Barras horizontales agrupadas. rows: [{label, ...valores}], series: [{key, label, color}] */
export function hbars(container, rows, series, { fmt = v => v, labelWidth = 150, barH = 12, gap = 2, groupGap = 14, labelLast = true } = {}) {
  container.innerHTML = "";
  if (!rows.length) { container.innerHTML = `<div class="muted tiny">Sin datos en el rango.</div>`; return; }
  const W = 560, right = 64;
  const groupH = series.length * barH + (series.length - 1) * gap;
  const H = rows.length * (groupH + groupGap) + 22;
  const max = niceMax(Math.max(...rows.flatMap(r => series.map(s => r[s.key] || 0))));
  const plotW = W - labelWidth - right;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" }, container);
  for (let i = 0; i <= 4; i++) {
    const x = labelWidth + (plotW * i) / 4;
    el("line", { x1: x, x2: x, y1: 0, y2: H - 18, stroke: "var(--grid)", "stroke-width": 1 }, svg);
    const t = el("text", { x, y: H - 4, "text-anchor": "middle", "font-size": 10.5, fill: "var(--text-muted)" }, svg);
    t.textContent = fmt((max * i) / 4);
  }
  rows.forEach((row, i) => {
    const y0 = i * (groupH + groupGap) + 4;
    const lbl = el("text", { x: labelWidth - 10, y: y0 + groupH / 2 + 4, "text-anchor": "end", "font-size": 12, fill: "var(--text-secondary)" }, svg);
    lbl.textContent = row.label;
    series.forEach((s, j) => {
      const v = row[s.key] || 0;
      const w = (plotW * v) / max;
      const y = y0 + j * (barH + gap);
      el("path", { d: barPath(labelWidth, y, Math.max(w, 1.5), barH, true), fill: s.color }, svg);
      if (labelLast && j === series.length - 1) {
        const t = el("text", { x: labelWidth + w + 6, y: y + barH - 2, "font-size": 11, fill: "var(--text-primary)" }, svg);
        t.textContent = fmt(v);
      }
      // zona de hover más grande que la barra
      const hit = el("rect", { x: labelWidth, y: y0 - 4, width: plotW, height: groupH + 8, fill: "transparent" }, svg);
      hit.addEventListener("mousemove", e => showTip(e, row.label, series.map(ss => [ss.label, fmt(row[ss.key] || 0), ss.color]).concat(row.extra || [])));
      hit.addEventListener("mouseleave", hideTip);
    });
  });
  el("line", { x1: labelWidth, x2: labelWidth, y1: 0, y2: H - 18, stroke: "var(--axis)", "stroke-width": 1 }, svg);
}

/** Columnas apiladas en el tiempo. rows: [{label, ...}], series apiladas de abajo hacia arriba */
export function vstack(container, rows, series, { fmt = v => v, tipTitle = r => r.label } = {}) {
  container.innerHTML = "";
  if (!rows.length) { container.innerHTML = `<div class="muted tiny">Sin turnos en el rango.</div>`; return; }
  const W = 560, H = 220, left = 34, bottom = 24, top = 8;
  const plotW = W - left - 6, plotH = H - bottom - top;
  const max = niceMax(Math.max(...rows.map(r => series.reduce((a, s) => a + (r[s.key] || 0), 0))));
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" }, container);
  for (let i = 0; i <= 4; i++) {
    const y = top + plotH - (plotH * i) / 4;
    el("line", { x1: left, x2: W - 6, y1: y, y2: y, stroke: "var(--grid)", "stroke-width": 1 }, svg);
    const t = el("text", { x: left - 6, y: y + 3.5, "text-anchor": "end", "font-size": 10.5, fill: "var(--text-muted)" }, svg);
    t.textContent = fmt((max * i) / 4);
  }
  const slot = plotW / rows.length;
  const bw = Math.max(2, Math.min(18, slot - 4));
  const every = Math.ceil(rows.length / 8);
  rows.forEach((row, i) => {
    const x = left + i * slot + (slot - bw) / 2;
    let acc = 0;
    series.forEach((s, j) => {
      const v = row[s.key] || 0;
      if (!v) return;
      const h = (plotH * v) / max;
      const y = top + plotH - acc - h;
      const isTop = series.slice(j + 1).every(ss => !(row[ss.key] > 0));
      el("path", { d: isTop ? barPath(x, y, bw, h - (acc ? 2 : 0), false) : `M${x},${y + 2} h${bw} v${h - 2} h${-bw} Z`, fill: s.color }, svg);
      acc += h;
    });
    if (i % every === 0) {
      const t = el("text", { x: x + bw / 2, y: H - 6, "text-anchor": "middle", "font-size": 10.5, fill: "var(--text-muted)" }, svg);
      t.textContent = row.label;
    }
    const hit = el("rect", { x: left + i * slot, y: top, width: slot, height: plotH, fill: "transparent" }, svg);
    hit.addEventListener("mousemove", e => showTip(e, tipTitle(row), series.map(s => [s.label, fmt(row[s.key] || 0), s.color]).concat(row.extra || [])));
    hit.addEventListener("mouseleave", hideTip);
  });
  el("line", { x1: left, x2: W - 6, y1: top + plotH, y2: top + plotH, stroke: "var(--axis)", "stroke-width": 1 }, svg);
}

/** Barra 100 % segmentada (p. ej. conversaciones que pasan / fallan) */
export function splitBar(container, parts) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  container.innerHTML = `<div style="display:flex;gap:2px;height:14px;border-radius:4px;overflow:hidden">${parts.map(p =>
    `<div title="${p.label}: ${p.value}" style="width:${(100 * p.value) / total}%;background:${p.color}"></div>`).join("")}</div>`;
}
