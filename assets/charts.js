// Hand-made SVG charts: a line chart with a crosshair, a ranked bar list and
// the dot strip on the front page. Colours come from CSS custom properties so
// light and dark mode swap in one place (style.css).

import { h, s, fmt } from "./util.js";

const CHAR_W = 6.6; // rough width of a 12px label character

// ---------------------------------------------------------------- scales

function niceStep(range, count) {
  const raw = range / Math.max(count, 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}

function niceTicks(min, max, count = 5) {
  if (min === max) { min -= 1; max += 1; }
  const step = niceStep(max - min, count);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

function linear(d0, d1, r0, r1) {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v) => r0 + (v - d0) * k;
}

/** Re-render on width changes; returns the render function. */
function responsive(container, render) {
  let lastWidth = 0;
  let frame = 0;
  const draw = () => {
    const w = Math.round(container.clientWidth);
    if (w && w !== lastWidth) {
      lastWidth = w;
      render(w);
    }
  };
  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    });
    ro.observe(container);
  }
  draw();
  if (!lastWidth) render(640);
}

// ---------------------------------------------------------------- legend & table

function legend(series) {
  if (series.length < 2) return null;
  return h(
    "ul",
    { class: "legend" },
    series.map((se) =>
      h("li", {}, h("span", { class: "key-line", style: `background:${se.color}` }), se.name),
    ),
  );
}

export function tableView(caption, columns, rows) {
  return h(
    "details",
    { class: "table-view" },
    h("summary", {}, "Show the numbers"),
    h(
      "div",
      { class: "table-scroll" },
      h(
        "table",
        {},
        h("caption", {}, caption),
        h("thead", {}, h("tr", {}, columns.map((c, i) => h("th", { scope: "col", class: i ? "num" : "" }, c)))),
        h("tbody", {}, rows.map((r) => h("tr", {}, r.map((cell, i) => (i ? h("td", { class: "num" }, cell) : h("th", { scope: "row" }, cell)))))),
      ),
    ),
  );
}

// ---------------------------------------------------------------- line chart

/**
 * series: [{name, color, points: [{p, x, y}]}]
 * opts: {yFormat, tickFormat, height, baseline, zero, area, label, periodFormat, endLabels}
 */
export function lineChart(container, series, opts = {}) {
  const yFormat = opts.yFormat || fmt.num;
  const tickFormat = opts.tickFormat || yFormat;
  const periodFormat = opts.periodFormat || fmt.period;
  const height = opts.height || 260;
  container.classList.add("chart");
  container.replaceChildren();

  const leg = legend(series);
  const plotWrap = h("div", { class: "plot", tabindex: "0", role: "img", "aria-label": opts.label || "Line chart" });
  const tip = h("div", { class: "tip", hidden: true });
  plotWrap.append(tip);
  if (leg) container.append(leg);
  container.append(plotWrap);

  const allPeriods = [];
  const seen = new Set();
  for (const se of series) for (const pt of se.points) if (!seen.has(pt.x)) { seen.add(pt.x); allPeriods.push(pt); }
  allPeriods.sort((a, b) => a.x - b.x);

  // table view: one row per period
  const cols = ["Period", ...series.map((se) => se.name)];
  const rows = allPeriods.map((pp) => [
    periodFormat(pp.p),
    ...series.map((se) => {
      const pt = se.points.find((q) => q.x === pp.x);
      return pt && pt.y != null ? yFormat(pt.y) : "–";
    }),
  ]);
  if (opts.table !== false) container.append(tableView(opts.label || "Chart data", cols, opts.tableNewestFirst === false ? rows : rows.reverse()));

  const ys = series.flatMap((se) => se.points.map((p) => p.y)).filter((v) => v != null);
  if (!ys.length) {
    plotWrap.append(h("p", { class: "empty" }, "No numbers for this yet."));
    return;
  }
  let yMin = Math.min(...ys), yMax = Math.max(...ys);
  if (opts.zero) yMin = Math.min(0, yMin);
  if (opts.baseline != null) { yMin = Math.min(yMin, opts.baseline); yMax = Math.max(yMax, opts.baseline); }
  const pad = (yMax - yMin) * 0.06 || 1;
  const ticks = niceTicks(opts.zero && yMin === 0 ? 0 : yMin - pad, yMax + pad, height < 220 ? 4 : 5);
  const xMin = allPeriods[0].x, xMax = allPeriods[allPeriods.length - 1].x;

  responsive(plotWrap, (W) => {
    const narrow = W < 480;
    const wantEnd = opts.endLabels !== false && !narrow && series.length <= 4;
    const tickW = Math.max(...ticks.map((t) => tickFormat(t).length)) * CHAR_W + 10;
    const endW = wantEnd ? Math.min(130, Math.max(...series.map((se) => se.name.length)) * CHAR_W + 22) : 12;
    const m = { t: 12, r: endW, b: 26, l: tickW };
    const iw = Math.max(40, W - m.l - m.r), ih = height - m.t - m.b;
    const x = linear(xMin, xMax, m.l, m.l + iw);
    const y = linear(ticks[0], ticks[ticks.length - 1], m.t + ih, m.t);

    const svg = s("svg", { width: W, height, viewBox: `0 0 ${W} ${height}`, "aria-hidden": "true" });
    // grid + y ticks
    for (const t of ticks) {
      svg.append(s("line", { class: "grid", x1: m.l, x2: m.l + iw, y1: y(t), y2: y(t) }));
      svg.append(s("text", { class: "tick", x: m.l - 8, y: y(t) + 4, "text-anchor": "end" }, tickFormat(t)));
    }
    svg.append(s("line", { class: "axis", x1: m.l, x2: m.l + iw, y1: m.t + ih, y2: m.t + ih }));
    if (opts.baseline != null) {
      svg.append(s("line", { class: "ref", x1: m.l, x2: m.l + iw, y1: y(opts.baseline), y2: y(opts.baseline) }));
    }
    // x ticks
    const span = Math.max(1, Math.round(xMax - xMin));
    const maxTicks = Math.max(2, Math.floor(iw / 64));
    const step = [1, 2, 5, 10, 20].find((st) => span / st <= maxTicks) || 25;
    for (let yr = Math.ceil(xMin); yr <= Math.floor(xMax); yr++) {
      if (yr % step) continue;
      const px = x(yr);
      svg.append(s("line", { class: "xtick", x1: px, x2: px, y1: m.t + ih, y2: m.t + ih + 4 }));
      svg.append(s("text", { class: "tick", x: px, y: height - 6, "text-anchor": "middle" }, String(yr)));
    }
    // series
    series.forEach((se) => {
      let d = "";
      let pen = false;
      for (const pt of se.points) {
        if (pt.y == null) { pen = false; continue; }
        d += `${pen ? "L" : "M"}${x(pt.x).toFixed(1)},${y(pt.y).toFixed(1)}`;
        pen = true;
      }
      if (opts.area && series.length === 1) {
        const pts = se.points.filter((p) => p.y != null);
        if (pts.length > 1) {
          const base = y(ticks[0]);
          const ad = `M${x(pts[0].x)},${base}` + pts.map((p) => `L${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join("") + `L${x(pts[pts.length - 1].x)},${base}Z`;
          svg.append(s("path", { d: ad, class: "area", style: `fill:${se.color}` }));
        }
      }
      svg.append(s("path", { d, class: "line", style: `stroke:${se.color}` }));
    });
    // end dots + labels with leader lines when they would collide
    const ends = series
      .map((se) => {
        const pts = se.points.filter((p) => p.y != null);
        const last = pts[pts.length - 1];
        return last ? { se, px: x(last.x), py: y(last.y), ly: y(last.y) } : null;
      })
      .filter(Boolean);
    for (const e of ends) {
      svg.append(s("circle", { class: "end-dot", cx: e.px, cy: e.py, r: 4, style: `fill:${e.se.color}` }));
    }
    if (wantEnd) {
      ends.sort((a, b) => a.py - b.py);
      const gap = 15;
      for (let i = 1; i < ends.length; i++) if (ends[i].ly - ends[i - 1].ly < gap) ends[i].ly = ends[i - 1].ly + gap;
      const overflow = ends.length ? ends[ends.length - 1].ly - (m.t + ih) : 0;
      if (overflow > 0) for (const e of ends) e.ly -= overflow;
      for (const e of ends) {
        const moved = Math.abs(e.ly - e.py) > 2;
        const lx = e.px + (moved ? 16 : 9);
        if (moved) svg.append(s("path", { class: "leader", d: `M${e.px + 5},${e.py}L${lx - 3},${e.ly}` }));
        svg.append(s("text", { class: "end-label", x: lx, y: e.ly + 4 }, e.se.name));
      }
    }
    // crosshair
    const cross = s("line", { class: "cross", y1: m.t, y2: m.t + ih, visibility: "hidden" });
    const markers = series.map((se) => s("circle", { class: "hover-dot", r: 4, style: `fill:${se.color}`, visibility: "hidden" }));
    svg.append(cross, ...markers);

    const old = plotWrap.querySelector("svg");
    if (old) old.replaceWith(svg); else plotWrap.prepend(svg);

    let idx = -1;
    const show = (i) => {
      idx = Math.max(0, Math.min(allPeriods.length - 1, i));
      const pp = allPeriods[idx];
      const px = x(pp.x);
      cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
      tip.replaceChildren(h("div", { class: "tip-period" }, periodFormat(pp.p)));
      series.forEach((se, k) => {
        const pt = se.points.find((q) => q.x === pp.x);
        if (pt && pt.y != null) {
          markers[k].setAttribute("cx", px); markers[k].setAttribute("cy", y(pt.y)); markers[k].setAttribute("visibility", "visible");
          tip.append(h("div", { class: "tip-row" }, h("span", { class: "key-line", style: `background:${se.color}` }), h("strong", {}, yFormat(pt.y)), series.length > 1 || opts.tipName ? h("span", { class: "tip-name" }, se.name) : null));
        } else markers[k].setAttribute("visibility", "hidden");
      });
      tip.hidden = false;
      const tw = tip.offsetWidth;
      const left = px + 12 + tw > W ? px - 12 - tw : px + 12;
      tip.style.left = `${Math.max(0, left)}px`;
      tip.style.top = `${m.t}px`;
    };
    const hide = () => {
      idx = -1;
      cross.setAttribute("visibility", "hidden");
      markers.forEach((mk) => mk.setAttribute("visibility", "hidden"));
      tip.hidden = true;
    };
    const nearest = (clientX) => {
      const rect = svg.getBoundingClientRect();
      const px = clientX - rect.left;
      let best = 0, bd = Infinity;
      allPeriods.forEach((pp, i) => {
        const dd = Math.abs(x(pp.x) - px);
        if (dd < bd) { bd = dd; best = i; }
      });
      return best;
    };
    plotWrap.onpointermove = (ev) => show(nearest(ev.clientX));
    plotWrap.onpointerleave = hide;
    plotWrap.onblur = hide;
    plotWrap.onkeydown = (ev) => {
      if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
        ev.preventDefault();
        show(idx < 0 ? allPeriods.length - 1 : idx + (ev.key === "ArrowRight" ? 1 : -1));
      } else if (ev.key === "Home") { ev.preventDefault(); show(0); }
      else if (ev.key === "End") { ev.preventDefault(); show(allPeriods.length - 1); }
      else if (ev.key === "Escape") hide();
    };
  });
}

// ---------------------------------------------------------------- ranked bars

/** rows: [{label, value, sub?, emph?}] — one hue, values printed at the end. */
export function barList(container, rows, opts = {}) {
  const format = opts.format || fmt.num;
  container.classList.add("bars");
  container.replaceChildren();
  const vals = rows.map((r) => r.value).filter((v) => v != null);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const span = hi - lo || 1;
  const zero = ((0 - lo) / span) * 100;
  const list = h("ul", { class: "bar-list", "aria-label": opts.label || "" });
  for (const r of rows) {
    const v = r.value;
    const width = v == null ? 0 : (Math.abs(v) / span) * 100;
    const left = v == null || v >= 0 ? zero : zero - width;
    list.append(
      h(
        "li",
        { class: r.emph ? "emph" : "" },
        h("span", { class: "bar-label" }, r.label, r.sub ? h("span", { class: "bar-sub" }, r.sub) : null),
        h(
          "span",
          { class: "bar-track", "aria-hidden": "true" },
          lo < 0 ? h("span", { class: "bar-zero", style: `left:${zero}%` }) : null,
          v == null ? null : h("span", { class: `bar ${v < 0 ? "neg" : "pos"}`, style: `left:${left}%;width:${Math.max(width, 0.6)}%` }),
        ),
        h("span", { class: "bar-value" }, v == null ? "–" : format(v)),
      ),
    );
  }
  container.append(list);
}

// ---------------------------------------------------------------- dot strip

/**
 * One dot per city along a 0–max% scale, packed so dots never overlap.
 * items: [{id, name, value (share %), fits, rent}]
 */
export function dotStrip(container, items, opts = {}) {
  const max = opts.max || 80;
  const ref = opts.ref ?? 30;
  container.classList.add("strip");
  container.replaceChildren();
  const tip = h("div", { class: "tip", hidden: true });
  const wrap = h("div", { class: "strip-plot", role: "img", "aria-label": opts.label || "" }, tip);
  container.append(wrap);

  responsive(wrap, (W) => {
    const r = W < 520 ? 4 : 5;
    const d = 2 * r + 2; // dot + 2px surface ring
    const m = { l: 10, r: 22, t: 30, b: 30 };
    const iw = W - m.l - m.r;
    const x = linear(0, max, m.l, m.l + iw);

    // pack: walk dots left to right, drop each at the first free height
    const placed = [];
    const sorted = [...items].sort((a, b) => a.value - b.value);
    for (const it of sorted) {
      const px = x(Math.min(it.value, max));
      let k = 0, py = 0;
      for (let tries = 0; tries < 200; tries++) {
        py = (tries % 2 ? 1 : -1) * Math.ceil(tries / 2) * (d * 0.87);
        const hit = placed.some((q) => Math.abs(q.px - px) < d && Math.hypot(q.px - px, q.py - py) < d);
        if (!hit) break;
        k++;
      }
      placed.push({ it, px, py });
    }
    const spread = Math.max(r * 2, ...placed.map((q) => Math.abs(q.py))) + r + 4;
    const band = 22; // a row for city names above and below the dots
    const mid = m.t + band + spread;
    const H = mid + spread + band + m.b;
    const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });
    for (const q of placed) q.cy = mid + q.py;

    for (let t = 0; t <= max; t += 10) {
      const px = x(t);
      svg.append(s("line", { class: "grid", x1: px, x2: px, y1: m.t, y2: H - m.b }));
      if (W >= 420 || t % 20 === 0)
        svg.append(s("text", { class: "tick", x: px, y: H - 10, "text-anchor": "middle" }, t === max && opts.overflow ? `${t}%+` : `${t}%`));
    }
    const rx = x(ref);
    const refText = `${ref}% of pay`;
    svg.append(s("line", { class: "ref-strong", x1: rx, x2: rx, y1: m.t - 18, y2: H - m.b }));
    svg.append(s("text", { class: "ref-label", x: rx + 6, y: m.t - 8 }, refText));

    // a few names, skipped when they would collide with each other or the 30% line
    const labelled = placed.filter((q) => opts.labelIds?.includes(q.it.id)).sort((a, b) => a.px - b.px);
    const boxes = [{ x: rx - 4, w: 8, above: true }, { x: rx - 4, w: 8, above: false }];
    const names = [];
    for (const q of labelled) {
      const w = q.it.name.length * CHAR_W;
      const above = q.cy <= mid;
      const ty = above ? m.t + 14 : H - m.b - band + 10;
      const lx = Math.min(Math.max(q.px - w / 2, 0), W - w);
      if (boxes.some((b) => b.above === above && lx < b.x + b.w + 8 && lx + w + 8 > b.x)) continue;
      boxes.push({ x: lx, w, above });
      svg.append(s("path", { class: "leader", d: `M${q.px},${above ? ty + 5 : ty - 13}L${q.px},${q.cy}` }));
      names.push(s("text", { class: "dot-label", x: lx, y: ty }, q.it.name));
    }
    for (const q of placed) {
      svg.append(s("circle", { class: `dot ${q.it.fits ? "fits" : "over"}`, cx: q.px, cy: q.cy, r }));
    }
    svg.append(...names);
    const ring = s("circle", { class: "dot-hover", r: r + 3, visibility: "hidden" });
    svg.append(ring);
    const old = wrap.querySelector("svg");
    if (old) old.replaceWith(svg); else wrap.prepend(svg);

    let current = null;
    const pick = (ev) => {
      const rect = svg.getBoundingClientRect();
      const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      let best = null, bd = 18;
      for (const q of placed) {
        const dd = Math.hypot(q.px - mx, q.cy - my);
        if (dd < bd) { bd = dd; best = q; }
      }
      return best;
    };
    wrap.onpointermove = (ev) => {
      const q = pick(ev);
      current = q;
      if (!q) { tip.hidden = true; ring.setAttribute("visibility", "hidden"); wrap.style.cursor = ""; return; }
      wrap.style.cursor = "pointer";
      ring.setAttribute("cx", q.px); ring.setAttribute("cy", q.cy); ring.setAttribute("visibility", "visible");
      tip.replaceChildren(...opts.tip(q.it));
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(W - tw, q.px - tw / 2))}px`;
      tip.style.top = `${Math.max(0, q.cy - tip.offsetHeight - 14)}px`;
    };
    wrap.onpointerleave = () => { tip.hidden = true; ring.setAttribute("visibility", "hidden"); current = null; };
    wrap.onclick = (ev) => {
      const q = pick(ev) || current;
      if (q && opts.onPick) opts.onPick(q.it.id);
    };
  });
}
