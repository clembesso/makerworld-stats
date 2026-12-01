/* Small SVG charts with crosshair tooltips (no library). */
import { niceStep } from "./core.js";
import { el, fmt, longDate, shortDate, svgEl } from "./ui.js";

function pathOf(vals, x, y) {
  let d = "", pen = false;
  vals.forEach((v, i) => {
    if (v == null) { pen = false; return; }
    d += (pen ? "L" : "M") + x(i) + "," + y(v);
    pen = true;
  });
  return d;
}

function grid(svg, { m, W, yTop, step, y, label }) {
  for (let v = 0; v <= yTop + 1e-9; v += step) {
    svg.append(svgEl("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: "var(--grid)", "stroke-width": 1 }));
    if (label) {
      const t = svgEl("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" });
      t.textContent = label(v);
      svg.append(t);
    }
  }
}

function dateLabels(svg, { dates, x, H, iw, maxLabels = 6, first = "middle" }) {
  const n = dates.length;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.min(maxLabels, Math.floor(iw / 64)))));
  for (let i = 0; i < n; i += every) {
    const t = svgEl("text", { x: x(i), y: H - 6, "text-anchor": i === 0 ? first : "middle" });
    t.textContent = shortDate(dates[i]);
    svg.append(t);
  }
}

function placeTip(tip, r, left) {
  tip.style.display = "block";
  tip.style.left = (left + 12 + tip.offsetWidth < r.width ? left + 12 : Math.max(4, left - 12 - tip.offsetWidth)) + "px";
  tip.style.top = "8px";
}

/* One line + optional forecast band and threshold. */
export function lineChart(host, { dates, values, band, threshold, yMax, height = 260, tipRows }) {
  host.replaceChildren();
  const W = Math.max(240, host.clientWidth || 700), H = height;
  const m = { l: 44, r: 12, t: 10, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = dates.length;
  const x = (i) => m.l + (n <= 1 ? iw / 2 : i * iw / (n - 1));
  const top = yMax || Math.max(1, ...values.filter((v) => v != null), ...(band ? band.hi.filter((v) => v != null) : []));
  const step = niceStep(top / 4), yTop = Math.ceil(top / step) * step;
  const y = (v) => m.t + ih - v / yTop * ih;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
  grid(svg, { m, W, yTop, step, y, label: (v) => fmt(v) });
  dateLabels(svg, { dates, x, H, iw });
  if (band) {
    let d = "";
    const idx = band.lo.map((v, i) => (v == null ? null : i)).filter((i) => i != null);
    idx.forEach((i, k) => { d += (k ? "L" : "M") + x(i) + "," + y(band.hi[i]); });
    [...idx].reverse().forEach((i) => { d += "L" + x(i) + "," + y(band.lo[i]); });
    if (idx.length) svg.append(svgEl("path", { d: d + "Z", fill: "var(--band)" }));
    if (band.mid) svg.append(svgEl("path", { d: pathOf(band.mid, x, y), fill: "none", stroke: "var(--series-1)",
      "stroke-width": 2, "stroke-dasharray": "5 4", "stroke-linecap": "round" }));
  }
  if (threshold != null) {
    svg.append(svgEl("line", { x1: m.l, x2: W - m.r, y1: y(threshold), y2: y(threshold),
      stroke: "var(--text-secondary)", "stroke-width": 1.5, "stroke-dasharray": "6 5" }));
  }
  svg.append(svgEl("path", { d: pathOf(values, x, y), fill: "none", stroke: "var(--series-1)",
    "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  const last = values.reduce((a, v, i) => (v != null ? i : a), -1);
  if (last >= 0) svg.append(svgEl("circle", { cx: x(last), cy: y(values[last]), r: 4.5,
    fill: "var(--series-1)", stroke: "var(--surface-1)", "stroke-width": 2 }));
  const hair = svgEl("line", { y1: m.t, y2: m.t + ih, stroke: "var(--text-muted)", "stroke-width": 1, visibility: "hidden" });
  const dot = svgEl("circle", { r: 4.5, fill: "var(--series-1)", stroke: "var(--surface-1)", "stroke-width": 2, visibility: "hidden" });
  const hit = svgEl("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent" });
  svg.append(hair, dot, hit);
  const tip = el("div", { class: "tip" });
  host.append(svg, tip);
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = (ev.clientX - r.left) * W / r.width;
    const i = Math.max(0, Math.min(n - 1, Math.round((px - m.l) / (iw / Math.max(1, n - 1)))));
    hair.setAttribute("x1", x(i)); hair.setAttribute("x2", x(i)); hair.setAttribute("visibility", "visible");
    const v = values[i] ?? band?.mid?.[i];
    if (v != null) { dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(v)); dot.setAttribute("visibility", "visible"); }
    tip.replaceChildren(el("div", { class: "muted", text: longDate(dates[i]) }), ...tipRows(i));
    placeTip(tip, r, x(i) / W * r.width);
  };
  const leave = () => { tip.style.display = "none"; hair.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); };
  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerdown", move);
  hit.addEventListener("pointerleave", leave);
}

/* Several lines on one axis. series: [{name, color, values, totals}] */
export function multiChart(host, { dates, series, height = 280, tipTitle }) {
  host.replaceChildren();
  const W = Math.max(240, host.clientWidth || 700), H = height;
  const m = { l: 44, r: 12, t: 10, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = dates.length;
  const x = (i) => m.l + (n <= 1 ? iw / 2 : i * iw / (n - 1));
  const top = Math.max(1, ...series.flatMap((s) => s.values.filter((v) => v != null)));
  const step = niceStep(top / 4), yTop = Math.ceil(top / step) * step;
  const y = (v) => m.t + ih - v / yTop * ih;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
  grid(svg, { m, W, yTop, step, y, label: (v) => (v ? "+" : "") + fmt(v) });
  dateLabels(svg, { dates, x, H, iw });
  const dots = series.map((s) => {
    svg.append(svgEl("path", { class: "ml", d: pathOf(s.values, x, y), fill: "none", stroke: s.color, style: `--c:${s.color}`,
      "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    const last = s.values.reduce((a, v, i) => (v != null ? i : a), -1);
    if (last >= 0) svg.append(svgEl("circle", { class: "ml", cx: x(last), cy: y(s.values[last]), r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2 }));
    return svgEl("circle", { class: "ml", r: 4.5, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2, visibility: "hidden" });
  });
  const hair = svgEl("line", { y1: m.t, y2: m.t + ih, stroke: "var(--text-muted)", "stroke-width": 1, visibility: "hidden" });
  const hit = svgEl("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent" });
  svg.append(hair, ...dots, hit);
  const tip = el("div", { class: "tip" });
  host.append(svg, tip);
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = (ev.clientX - r.left) * W / r.width;
    const i = Math.max(0, Math.min(n - 1, Math.round((px - m.l) / (iw / Math.max(1, n - 1)))));
    hair.setAttribute("x1", x(i)); hair.setAttribute("x2", x(i)); hair.setAttribute("visibility", "visible");
    series.forEach((s, k) => {
      const v = s.values[i];
      if (v == null) { dots[k].setAttribute("visibility", "hidden"); return; }
      dots[k].setAttribute("cx", x(i)); dots[k].setAttribute("cy", y(v)); dots[k].setAttribute("visibility", "visible");
    });
    const rows = series.filter((s) => s.values[i] != null).sort((a, b) => b.values[i] - a.values[i])
      .map((s) => el("div", { class: "row", style: `--c:${s.color}` }, el("span", { class: "sw" }),
        el("span", { text: s.name }), el("b", { class: "num", text: "+" + fmt(s.values[i]), style: `color:${s.color};font-size:13px` }),
        el("span", { class: "g num", text: `(${fmt(s.totals[i])})` })));
    tip.replaceChildren(el("div", { class: "muted", text: tipTitle(dates[i], dates[0]) }), ...rows);
    placeTip(tip, r, x(i) / W * r.width);
  };
  const leave = () => { tip.style.display = "none"; hair.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); };
  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerdown", move);
  hit.addEventListener("pointerleave", leave);
}

/* Bars (one series), tooltip per bar. */
export function barChart(host, { labels, values, height = 200, tipLabel, unit = "pts" }) {
  host.replaceChildren();
  const W = Math.max(240, host.clientWidth || 700), H = height;
  const m = { l: 38, r: 8, t: 10, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = values.length;
  const step = niceStep(Math.max(1, ...values) / 4);
  const yTop = Math.ceil(Math.max(1, ...values) / step) * step;
  const y = (v) => m.t + ih - v / yTop * ih;
  const slot = iw / n, bw = Math.max(3, slot - 2);
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
  grid(svg, { m, W, yTop, step, y, label: (v) => fmt(v) });
  const tip = el("div", { class: "tip" });
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.min(7, Math.floor(iw / 56)))));
  values.forEach((v, i) => {
    const bx = m.l + i * slot + 1, h = Math.max(0, ih - (y(v) - m.t));
    const r = Math.min(4, bw / 2, h), top = y(v);
    const d = h <= 0 ? "" : `M${bx},${m.t + ih}V${top + r}Q${bx},${top} ${bx + r},${top}H${bx + bw - r}Q${bx + bw},${top} ${bx + bw},${top + r}V${m.t + ih}Z`;
    const bar = svgEl("path", { d, fill: "var(--series-1)" });
    const hit = svgEl("rect", { x: m.l + i * slot, y: m.t, width: slot, height: ih, fill: "transparent", tabindex: 0 });
    const show = () => {
      bar.classList.add("on");
      tip.replaceChildren(el("div", { class: "muted", text: tipLabel(i) }), el("b", { class: "num", text: `${fmt(v, 2)} ${unit}` }));
      const rr = svg.getBoundingClientRect();
      placeTip(tip, rr, (bx / W) * rr.width);
    };
    const hide = () => { bar.classList.remove("on"); tip.style.display = "none"; };
    hit.addEventListener("pointerenter", show); hit.addEventListener("focus", show);
    hit.addEventListener("pointerleave", hide); hit.addEventListener("blur", hide);
    svg.append(bar, hit);
    if (i % every === 0) {
      const t = svgEl("text", { x: bx + bw / 2, y: H - 6, "text-anchor": "middle" });
      t.textContent = labels[i];
      svg.append(t);
    }
  });
  host.append(svg, tip);
}
