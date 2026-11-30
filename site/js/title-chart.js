/*
 * title-chart.js: the 🏆 Title race tab, a D3 line chart of every team's
 * title odds over the course of the tournament.
 *
 * Data is site/data/title_odds.json, precomputed by
 * scripts/build_title_odds.mjs with the time machine (see title-odds.js), so
 * this file only draws. Odds move only when a result comes in, so lines are
 * steps. The top contenders get color and a legend; everyone else is a muted
 * gray line. Hover (or arrow keys) moves a crosshair that snaps to the nearest
 * result and lists the odds at that moment. Stage bands mark the group stage
 * and each knockout round. When the time machine is wound back, a marker
 * shows where on the race you are.
 *
 * D3 v7.9.0 is vendored (js/vendor/d3.min.js, ISC license) and loaded lazily
 * the first time the tab draws, so no other tab pays for it.
 */

import { displayName, flag, esc, kickoffParts } from "./format.js";
import {
  pickContenders, stageSpans, pointIndexAt, biggestSwings, fmtOdds,
} from "./title-odds.js";

// Categorical slots stepped for a dark surface, fixed order, assigned to
// contenders by peak odds (validated: CVD and normal-vision separation pass
// against the page background).
const SERIES = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23"];
const STAGE_SHORT = {
  "Group stage": "Groups", "Round of 32": "R32", "Round of 16": "R16",
  "Quarter-finals": "QF", "Semi-finals": "SF", "Final": "Final",
};
const DAY = 864e5;

let d3Promise = null;
let resizeObserver = null;
function loadD3() {
  if (globalThis.d3) return Promise.resolve(globalThis.d3);
  d3Promise ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = new URL("./vendor/d3.min.js", import.meta.url).href;
    s.onload = () => resolve(globalThis.d3);
    s.onerror = () => { d3Promise = null; reject(new Error("couldn't load the chart library")); };
    document.head.append(s);
  });
  return d3Promise;
}

const matchLine = (m) => `${m.id.startsWith("m") ? `M${m.id.slice(1)} ` : ""}` +
  `${displayName(m.a)} ${m.score[0]}–${m.score[1]} ${displayName(m.b)}` +
  (m.winner && m.score[0] === m.score[1] ? ` (${displayName(m.winner)} on pens)` : "");

/** What a checkpoint is "after", in words. */
function pointCaption(pt) {
  if (!pt.cutoff) return "Before kickoff";
  const { dateLabel } = kickoffParts(pt.cutoff);
  return pt.matches.length === 1
    ? `After ${matchLine(pt.matches[0])}`
    : `After ${pt.matches.length} matches on ${dateLabel}`;
}

/** Headline sentence(s), computed from the data. */
function summary(data, contenders) {
  const { teams, points } = data;
  const first = points[0].p, last = points[points.length - 1].p;
  const champ = last.findIndex((p) => p >= 1);
  const fav = first.indexOf(Math.max(...first));
  const parts = [];
  if (champ >= 0) {
    parts.push(`${flag(teams[champ])} <strong>${esc(displayName(teams[champ]))}</strong> won it all,
      starting from ${fmtOdds(first[champ])} before kickoff` +
      (fav !== champ ? ` (${esc(displayName(teams[fav]))} was the favorite at ${fmtOdds(first[fav])}).` : ", as the favorite."));
  } else {
    parts.push(`${esc(displayName(teams[contenders[0]]))} has had the highest odds at any point.`);
  }
  // The final itself always swings two teams by about half; skip it, since a
  // coin flip resolving isn't the story.
  const big = biggestSwings(data, 5).find((s) => s.at < points.length - 1);
  if (big) {
    const pt = points[big.at];
    parts.push(`The biggest single swing: ${esc(displayName(big.team))}
      ${big.delta > 0 ? "up" : "down"} ${Math.abs(big.delta * 100).toFixed(0)} points
      (${fmtOdds(big.before)} to ${fmtOdds(big.after)}) ${pt.matches.length === 1
        ? `after ${esc(matchLine(pt.matches[0]))}` : `on ${kickoffParts(pt.cutoff).dateLabel}`}.`);
  }
  return parts.map((s) => `<p>${s}</p>`).join("");
}

/** The numbers behind the chart: odds at the end of each stage. */
function stageTable(data, contenders) {
  const { teams, points } = data;
  const rows = [{ label: "Before kickoff", i: 0 },
    ...stageSpans(points).map((s) => ({ label: `After the ${s.stage.toLowerCase()}`, i: s.to }))];
  return `
    <details class="race-table">
      <summary>Show the numbers</summary>
      <div class="table-scroll"><table>
        <thead><tr><th></th>${contenders.map((t) =>
          `<th>${flag(teams[t])} ${esc(displayName(teams[t]))}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(({ label, i }) => `<tr><td>${esc(label)}</td>${contenders.map((t) =>
          `<td>${fmtOdds(points[i].p[t])}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>
    </details>`;
}

/** Render the tab. Safe to call on every renderAll: it only redraws when the
 *  data or the time-machine position changed, plus on resize. */
export function renderTitleRace(S, el) {
  const data = S.titleOdds;
  const key = `${data ? data.points.length : S.titleOddsError ? "err" : "none"}|${S.asOf ?? ""}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;

  if (!data) {
    el.innerHTML = `<div class="card"><h2>🏆 The title race</h2><p class="muted">${
      S.titleOddsError ? "Couldn't load the title-race data." : "Loading…"}</p></div>`;
    return;
  }
  const contenders = pickContenders(data, SERIES.length);
  const asOfIdx = pointIndexAt(data.points, S.asOf);
  el.innerHTML = `
    <div class="card summary">
      <h2>🏆 The title race</h2>
      ${summary(data, contenders)}
      <p class="muted small">Each point re-runs the full ${data.nSims.toLocaleString()}-tournament
        simulation using only the results known by then (the same numbers the 🕰 time machine
        shows). Hover or tap the chart for exact odds.</p>
    </div>
    <div class="card race">
      <h3 class="race-title">Chance of winning the World Cup</h3>
      <div class="race-legend small">${contenders.map((t, k) => `
        <button type="button" class="race-key" data-race-team="${t}">
          <i style="background:${SERIES[k]}"></i>${flag(data.teams[t])} ${esc(displayName(data.teams[t]))}</button>`).join("")}
        <span class="race-key muted"><i class="other"></i>Everyone else</span>
      </div>
      <div class="race-chart" tabindex="0" role="img"
        aria-label="Line chart of each team's title odds after every match. Use the arrow keys to step through results."></div>
      ${asOfIdx !== null ? `<p class="muted small">🕰 The dashed line marks where the time machine has you: ${esc(pointCaption(data.points[asOfIdx]))}.</p>` : ""}
      ${stageTable(data, contenders)}
    </div>`;

  const box = el.querySelector(".race-chart");
  loadD3().then((d3) => {
    const draw = () => drawChart(d3, box, data, contenders, asOfIdx);
    draw();
    // Redraw on width changes only (height follows width).
    let lastW = box.clientWidth;
    resizeObserver?.disconnect();
    resizeObserver = new ResizeObserver(() => {
      if (box.isConnected && box.clientWidth && box.clientWidth !== lastW) {
        lastW = box.clientWidth; draw();
      }
    });
    resizeObserver.observe(box);
  }).catch((err) => {
    box.innerHTML = `<p class="muted">${esc(err.message)}. The table below has the numbers.</p>`;
  });

  el.querySelectorAll("[data-race-team]").forEach((b) => {
    const t = +b.dataset.raceTeam;
    const on = () => {
      box.classList.add("focus");
      box.querySelector(`.race-line[data-t="${t}"]`)?.classList.add("hi");
    };
    const off = () => { box.classList.remove("focus"); box.querySelectorAll(".race-line.hi").forEach((n) => n.classList.remove("hi")); };
    b.addEventListener("pointerenter", on); b.addEventListener("pointerleave", off);
    b.addEventListener("focus", on); b.addEventListener("blur", off);
  });
}

function drawChart(d3, box, data, contenders, asOfIdx) {
  const { teams, points } = data;
  const W = Math.max(300, box.clientWidth);
  const narrow = W < 560;
  const H = Math.round(Math.min(440, Math.max(280, W * 0.55)));
  const m = { top: 26, right: narrow ? 12 : 84, bottom: 28, left: 40 };

  // x is real time: the baseline sits a day before the opener, and the last
  // step runs a day past the final so its level is visible.
  const xs = points.map((pt, i) => i === 0
    ? Date.parse(points[1]?.cutoff ?? Date.now()) - DAY
    : Date.parse(pt.cutoff));
  const xEnd = xs[xs.length - 1] + DAY;
  const x = d3.scaleTime().domain([xs[0], xEnd]).range([m.left, W - m.right]);
  const y = d3.scaleLinear().domain([0, 1]).range([H - m.bottom, m.top]);

  box.innerHTML = "";
  const svg = d3.select(box).append("svg")
    .attr("viewBox", `0 0 ${W} ${H}`).attr("width", W).attr("height", H)
    .attr("aria-hidden", "true");

  // Stage bands: each starts at its first result and runs to the next stage's.
  const spans = stageSpans(points);
  const bands = svg.append("g");
  spans.forEach((s, k) => {
    const x0 = k === 0 ? x(xs[0]) : x(xs[s.from]);
    const x1 = k === spans.length - 1 ? x(xEnd) : x(xs[spans[k + 1].from]);
    if (k % 2 === 1) {
      bands.append("rect").attr("class", "race-band")
        .attr("x", x0).attr("y", m.top).attr("width", x1 - x0).attr("height", H - m.top - m.bottom);
    }
    const label = narrow || x1 - x0 < 60 ? STAGE_SHORT[s.stage] : s.stage;
    if (x1 - x0 >= 18) {
      bands.append("text").attr("class", "race-stage")
        .attr("x", (x0 + x1) / 2).attr("y", m.top - 9).attr("text-anchor", "middle").text(label);
    }
  });

  // Recessive grid + axes.
  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  svg.append("g").selectAll("line").data(yTicks).join("line")
    .attr("class", "race-grid").attr("x1", m.left).attr("x2", W - m.right)
    .attr("y1", y).attr("y2", y);
  svg.append("g").selectAll("text").data(yTicks).join("text")
    .attr("class", "race-axis").attr("x", m.left - 6).attr("y", (d) => y(d) + 3)
    .attr("text-anchor", "end").text((d) => `${d * 100}%`);
  svg.append("g").attr("class", "race-axis")
    .attr("transform", `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).ticks(narrow ? 4 : 7).tickFormat(d3.timeFormat("%b %-d")).tickSizeOuter(0))
    .call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll(".tick line").remove());

  // Lines: muted field first, contenders on top in reverse rank order so the
  // top contender is drawn last.
  const line = (t) => d3.line()
    .x((d, i) => x(i < xs.length ? xs[i] : xEnd)).y((d) => y(d)).curve(d3.curveStepAfter)(
      [...points.map((pt) => pt.p[t]), points[points.length - 1].p[t]]);
  const cset = new Set(contenders);
  const gLines = svg.append("g");
  teams.forEach((_, t) => {
    if (cset.has(t) || points.every((pt) => pt.p[t] === 0)) return;
    gLines.append("path").attr("class", "race-line muted").attr("data-t", t).attr("d", line(t));
  });
  [...contenders].reverse().forEach((t) => {
    const k = contenders.indexOf(t);
    gLines.append("path").attr("class", "race-line").attr("data-t", t)
      .attr("stroke", SERIES[k]).attr("d", line(t));
  });

  // Direct label for the champion (or leader) at the right edge. The others
  // end at 0%, where labels would pile up, so the legend names them.
  const lastP = points[points.length - 1].p;
  const leader = lastP.indexOf(Math.max(...lastP));
  if (!narrow && cset.has(leader)) {
    svg.append("text").attr("class", "race-endlabel")
      .attr("x", x(xEnd) + 6).attr("y", y(lastP[leader]) + 4)
      .text(`${displayName(teams[leader])} ${fmtOdds(lastP[leader])}`);
  }

  // Time-machine marker.
  if (asOfIdx !== null) {
    svg.append("line").attr("class", "race-asof")
      .attr("x1", x(xs[asOfIdx])).attr("x2", x(xs[asOfIdx]))
      .attr("y1", m.top).attr("y2", H - m.bottom);
  }

  // Hover layer: a crosshair that snaps to the nearest result, a dot on each
  // contender, and an HTML tooltip. Pointer and arrow keys both drive it.
  const cross = svg.append("line").attr("class", "race-cross")
    .attr("y1", m.top).attr("y2", H - m.bottom).style("display", "none");
  const dots = svg.append("g").style("display", "none");
  const tip = d3.select(box).append("div").attr("class", "race-tip").style("display", "none");
  let cur = null;

  function show(i) {
    cur = i;
    const pt = points[i], cx = x(xs[i]);
    cross.attr("x1", cx).attr("x2", cx).style("display", null);
    dots.style("display", null).selectAll("circle").data(contenders).join("circle")
      .attr("class", "race-dot").attr("r", 4).attr("cx", cx)
      .attr("cy", (t) => y(pt.p[t])).attr("fill", (t) => SERIES[contenders.indexOf(t)]);
    const prev = points[i - 1]?.p;
    const rows = teams.map((name, t) => ({ name, t, p: pt.p[t], d: prev ? pt.p[t] - prev[t] : 0 }))
      .filter((r) => r.p > 0).sort((a, b) => b.p - a.p).slice(0, 8);
    const more = pt.matches.length > 1
      ? `<div class="race-tip-matches">${pt.matches.slice(0, 4).map((mm) => esc(matchLine(mm))).join("<br>")}${
          pt.matches.length > 4 ? `<br>+${pt.matches.length - 4} more` : ""}</div>` : "";
    tip.html(`
      <div class="race-tip-head">${esc(pointCaption(pt))}</div>
      ${pt.cutoff ? `<div class="race-tip-date">${kickoffParts(pt.cutoff).dateLabel}</div>` : ""}
      ${more}
      <table>${rows.map((r) => {
        const k = contenders.indexOf(r.t);
        const delta = Math.abs(r.d) >= 0.005
          ? `<span class="race-delta ${r.d > 0 ? "up" : "down"}">${r.d > 0 ? "+" : "−"}${Math.abs(r.d * 100).toFixed(1)}</span>` : "";
        return `<tr><td><i style="background:${k >= 0 ? SERIES[k] : "var(--muted)"}"></i>${
          flag(r.name)} ${esc(displayName(r.name))}</td><td>${fmtOdds(r.p)}</td><td>${delta}</td></tr>`;
      }).join("")}</table>`).style("display", null);
    // Keep the tooltip inside the chart: flip to the left past the middle.
    const tw = tip.node().offsetWidth;
    const left = cx > W / 2 ? cx - tw - 12 : cx + 12;
    tip.style("left", `${Math.max(0, Math.min(W - tw, left))}px`).style("top", `${m.top}px`);
  }
  function hide() {
    cur = null;
    cross.style("display", "none"); dots.style("display", "none"); tip.style("display", "none");
  }
  const nearest = (px) => {
    const t = x.invert(px).getTime();
    let best = 0;
    xs.forEach((v, i) => { if (Math.abs(v - t) < Math.abs(xs[best] - t)) best = i; });
    return best;
  };

  svg.append("rect").attr("class", "race-hit")
    .attr("x", m.left).attr("y", m.top).attr("width", W - m.left - m.right)
    .attr("height", H - m.top - m.bottom)
    .on("pointermove pointerdown", (ev) => show(nearest(d3.pointer(ev)[0])))
    .on("pointerleave", hide);

  box.onkeydown = (ev) => {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    ev.preventDefault();
    const start = cur ?? (ev.key === "ArrowLeft" ? points.length : -1);
    show(Math.max(0, Math.min(points.length - 1, start + (ev.key === "ArrowRight" ? 1 : -1))));
  };
  box.onblur = hide;
}
