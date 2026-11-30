/*
 * title-odds.js: the title race, precomputed with the time machine.
 *
 * For every moment a result came in, re-run the simulation using only the
 * results up to that kickoff (resultsAsOf, the same filter the time-machine
 * picker uses) and record each team's odds of winning the final. Matches that
 * kick off at the same instant (the simultaneous last group games) share one
 * checkpoint, because the filter can't separate them. A "before kickoff"
 * checkpoint with no results at all comes first.
 *
 * Every checkpoint uses the same sim count and seed as the site (100k, seed
 * 42), so each point on the chart is exactly what the time machine would show
 * at that match. The shared seed also acts as common random numbers: a line
 * only moves when a result actually changed something, not from fresh noise.
 *
 * Pure module (no DOM, no d3), so node tests import it directly. The
 * generator script is scripts/build_title_odds.mjs; the chart that draws the
 * output is site/js/title-chart.js.
 */

import {
  prepare, prepareResults, resultsAsOf, runSims, appearanceProbs,
} from "./sim-core.js";

/** Chart bands, in tournament order. The third-place match shares "Final". */
export const STAGES = ["Group stage", "Round of 32", "Round of 16",
                       "Quarter-finals", "Semi-finals", "Final"];

const ROUND_STAGE = {
  "Round of 32": "Round of 32",
  "Round of 16": "Round of 16",
  "Quarter-final": "Quarter-finals",
  "Semi-final": "Semi-finals",
  "Match for third place": "Final",
  "Final": "Final",
};

/**
 * Played matches grouped by kickoff instant, in order. A group game counts as
 * played once it has a score; a knockout game once it has a winner and score
 * (the same rule as the time-machine picker). Returns
 * [{ cutoff, stage, matches: [{id, a, b, score, winner?}] }].
 */
export function titleCheckpoints(tournament, results) {
  const played = [];
  for (const g of tournament.group_games) {
    const s = results?.group_results?.[g.id];
    if (s) played.push({ kickoff: g.kickoff, stage: "Group stage",
                         match: { id: g.id, a: g.a, b: g.b, score: s } });
  }
  for (const m of tournament.knockout) {
    const e = results?.knockout?.[m.id];
    if (!e?.winner || !e.score) continue;
    played.push({ kickoff: m.kickoff, stage: ROUND_STAGE[m.round],
                  match: { id: m.id, a: e.team1, b: e.team2, score: e.score,
                           winner: e.winner } });
  }
  played.sort((x, y) => Date.parse(x.kickoff) - Date.parse(y.kickoff));

  const out = [];
  for (const p of played) {
    const last = out[out.length - 1];
    if (last && Date.parse(last.cutoff) === Date.parse(p.kickoff)) {
      last.matches.push(p.match);
    } else {
      out.push({ cutoff: p.kickoff, stage: p.stage, matches: [p.match] });
    }
  }
  return out;
}

/**
 * Title odds at every checkpoint. Returns
 *   { nSims, seed, teams: [48 names], points: [{ cutoff, stage, matches, p }] }
 * where p[i] is teams[i]'s title probability (exact multiples of 1/nSims).
 * points[0] is the pre-tournament baseline (cutoff null, no matches).
 * `onPoint(i, total)` reports progress; `limit` keeps only the first N
 * checkpoints after the baseline (for fast tests).
 */
export function computeTitleOdds(tournament, results, opts = {}) {
  const { nSims = 100000, seed = 42, onPoint, limit = Infinity } = opts;
  const prep = prepare(tournament);
  const checkpoints = [
    { cutoff: null, stage: "Group stage", matches: [] },
    ...titleCheckpoints(tournament, results).slice(0, limit),
  ];
  const empty = { group_results: {}, knockout: {} };
  const points = checkpoints.map((cp, i) => {
    const asOf = cp.cutoff ? resultsAsOf(tournament, results, cp.cutoff) : empty;
    const store = runSims(prep, prepareResults(prep, asOf), nSims, seed);
    const p = new Array(prep.teams.length).fill(0);
    for (const [t, q] of appearanceProbs(prep, store).champion) p[t] = q;
    onPoint?.(i + 1, checkpoints.length);
    return { ...cp, p };
  });
  return { nSims, seed, teams: prep.teams, points };
}

/**
 * The teams to draw in color: the `k` highest peaks over the whole race
 * (ties broken by final odds, then name). Everyone else is drawn muted.
 * Returns team indices, best peak first.
 */
export function pickContenders(data, k = 6) {
  const { teams, points } = data;
  const last = points[points.length - 1].p;
  return teams.map((name, t) => ({
    t, name, peak: Math.max(...points.map((pt) => pt.p[t])), last: last[t],
  }))
    .sort((x, y) => y.peak - x.peak || y.last - x.last || x.name.localeCompare(y.name))
    .slice(0, k)
    .map((x) => x.t);
}

/**
 * Contiguous runs of checkpoints in the same stage, for the chart's shaded
 * bands: [{ stage, from, to }] as point indices (inclusive). The baseline
 * belongs to the group stage.
 */
export function stageSpans(points) {
  const spans = [];
  points.forEach((pt, i) => {
    const last = spans[spans.length - 1];
    if (last && last.stage === pt.stage) last.to = i;
    else spans.push({ stage: pt.stage, from: i, to: i });
  });
  return spans;
}

/** The last checkpoint at or before `cutoff` (a kickoff ISO), or null. */
export function pointIndexAt(points, cutoff) {
  if (!cutoff) return null;
  const cut = Date.parse(cutoff);
  let idx = 0;
  points.forEach((pt, i) => { if (pt.cutoff && Date.parse(pt.cutoff) <= cut) idx = i; });
  return idx;
}

/**
 * The largest single-checkpoint moves in anyone's title odds, biggest first:
 * [{ team, at, delta, before, after }] where `at` is the index of the point
 * whose results caused the move.
 */
export function biggestSwings(data, n = 3) {
  const { teams, points } = data;
  const swings = [];
  for (let i = 1; i < points.length; i++) {
    teams.forEach((team, t) => {
      const before = points[i - 1].p[t], after = points[i].p[t];
      if (after !== before) swings.push({ team, at: i, delta: after - before, before, after });
    });
  }
  return swings.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta)).slice(0, n);
}

/** Title-odds label: one decimal, with the ends spelled out exactly. */
export function fmtOdds(p) {
  if (p >= 1) return "100%";
  if (p <= 0) return "0%";
  if (p < 0.001) return "<0.1%";
  return `${(p * 100).toFixed(1)}%`;
}
