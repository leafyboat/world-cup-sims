/*
 * Node tests for the title-race precompute (site/js/title-odds.js) and the
 * committed site/data/title_odds.json it produces.
 *
 * The precompute is the time machine run at every result: each checkpoint
 * must equal a fresh simulation on resultsAsOf(...) with the same sim count
 * and seed, so the chart shows exactly what the time machine would.
 *
 * Run from the repo root:  node --test "tests/**"
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  prepare, prepareResults, runSims, appearanceProbs, resultsAsOf,
} from "../site/js/sim-core.js";
import {
  titleCheckpoints, computeTitleOdds, pickContenders, stageSpans,
  pointIndexAt, biggestSwings, fmtOdds, STAGES,
} from "../site/js/title-odds.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../site/data/${f}`, import.meta.url)));
const tournament = read("tournament.json");
const results = read("results.json");
const committed = read("title_odds.json");
const prep = prepare(tournament);

/** Title odds from a fresh run, as a dense per-team array. */
function freshOdds(res, n, seed = 42) {
  const store = runSims(prep, prepareResults(prep, res), n, seed);
  const p = new Array(prep.teams.length).fill(0);
  for (const [t, q] of appearanceProbs(prep, store).champion) p[t] = q;
  return p;
}
const sum = (arr) => arr.reduce((s, v) => s + v, 0);

// --- checkpoints -----------------------------------------------------------------

test("titleCheckpoints: no results means no checkpoints", () => {
  assert.deepEqual(titleCheckpoints(tournament, { group_results: {}, knockout: {} }), []);
});

test("titleCheckpoints: every played match once, in strictly increasing time", () => {
  const cps = titleCheckpoints(tournament, results);
  const nPlayed = Object.keys(results.group_results).length +
    Object.values(results.knockout).filter((e) => e.winner && e.score).length;
  assert.equal(sum(cps.map((c) => c.matches.length)), nPlayed);
  const ids = cps.flatMap((c) => c.matches.map((m) => m.id));
  assert.equal(new Set(ids).size, ids.length);
  for (let i = 1; i < cps.length; i++) {
    assert.ok(Date.parse(cps[i].cutoff) > Date.parse(cps[i - 1].cutoff));
  }
});

test("titleCheckpoints: simultaneous kickoffs share a checkpoint", () => {
  // Matches in different venue time zones can start at the same instant.
  const cps = titleCheckpoints(tournament, results);
  const byInstant = new Map();
  for (const g of tournament.group_games) {
    if (!results.group_results[g.id]) continue;
    const k = Date.parse(g.kickoff);
    byInstant.set(k, (byInstant.get(k) ?? 0) + 1);
  }
  const shared = [...byInstant.values()].filter((c) => c > 1).length;
  assert.ok(shared > 0, "the final group round has simultaneous kickoffs");
  assert.equal(cps.filter((c) => c.matches.length > 1).length, shared);
});

test("titleCheckpoints: stages run in tournament order", () => {
  const order = titleCheckpoints(tournament, results).map((c) => STAGES.indexOf(c.stage));
  assert.ok(order.every((s) => s >= 0));
  for (let i = 1; i < order.length; i++) assert.ok(order[i] >= order[i - 1]);
  assert.equal(order[order.length - 1], STAGES.indexOf("Final"));
});

// --- the precompute equals the time machine ----------------------------------

test("computeTitleOdds: baseline and early points equal fresh time-machine runs", () => {
  const n = 2000;
  const data = computeTitleOdds(tournament, results, { nSims: n, seed: 42, limit: 3 });
  assert.equal(data.points.length, 4);
  assert.equal(data.points[0].cutoff, null);
  assert.deepEqual(data.points[0].matches, []);
  assert.deepEqual(data.points[0].p, freshOdds({ group_results: {}, knockout: {} }, n));
  const cp = data.points[3];
  assert.deepEqual(cp.p, freshOdds(resultsAsOf(tournament, results, cp.cutoff), n));
  for (const pt of data.points) assert.ok(Math.abs(sum(pt.p) - 1) < 1e-9);
});

test("computeTitleOdds: onPoint reports progress through every checkpoint", () => {
  const seen = [];
  computeTitleOdds(tournament, results, { nSims: 200, limit: 2, onPoint: (i, n) => seen.push([i, n]) });
  assert.deepEqual(seen, [[1, 3], [2, 3], [3, 3]]);
});

// --- the committed data file ---------------------------------------------------

test("title_odds.json: one point per checkpoint plus the baseline, same teams", () => {
  const cps = titleCheckpoints(tournament, results);
  assert.equal(committed.points.length, cps.length + 1);
  assert.deepEqual(committed.teams, prep.teams);
  assert.equal(committed.points[0].cutoff, null);
  committed.points.slice(1).forEach((pt, i) => {
    assert.equal(pt.cutoff, cps[i].cutoff);
    assert.deepEqual(pt.matches.map((m) => m.id), cps[i].matches.map((m) => m.id));
  });
});

test("title_odds.json: uses the site's sim count and seed", () => {
  assert.equal(committed.nSims, 100000);
  assert.equal(committed.seed, 42);
});

test("title_odds.json: each point is a probability distribution", () => {
  for (const pt of committed.points) {
    assert.equal(pt.p.length, 48);
    assert.ok(pt.p.every((q) => q >= 0 && q <= 1));
    assert.ok(Math.abs(sum(pt.p) - 1) < 1e-9);
  }
});

test("title_odds.json: the champion ends at 100%, a knockout loser stays at 0", () => {
  const last = committed.points[committed.points.length - 1].p;
  const champ = results.knockout.m104.winner;
  assert.equal(last[prep.ti.get(champ)], 1);
  committed.points.forEach((pt, i) => {
    for (const m of pt.matches) {
      if (!m.winner || m.id === "m103") continue;     // 3rd-place loser was already out
      const loser = prep.ti.get(m.winner === m.a ? m.b : m.a);
      for (const later of committed.points.slice(i)) assert.equal(later.p[loser], 0);
    }
  });
});

test("title_odds.json: is fresh (a mid-tournament point matches a re-run)", () => {
  // Last group-stage checkpoint: the bracket is set, nothing is decided yet.
  const i = committed.points.findLastIndex((pt) => pt.stage === "Group stage");
  const pt = committed.points[i];
  assert.deepEqual(pt.p, freshOdds(resultsAsOf(tournament, results, pt.cutoff), committed.nSims));
});

// --- chart helpers -------------------------------------------------------------

const toy = {
  teams: ["A", "B", "C", "D"],
  points: [
    { cutoff: null, stage: "Group stage", matches: [], p: [0.4, 0.3, 0.2, 0.1] },
    { cutoff: "2026-06-11T13:00:00-06:00", stage: "Group stage", matches: [], p: [0.5, 0.3, 0.2, 0] },
    { cutoff: "2026-06-28T12:00:00-07:00", stage: "Round of 32", matches: [], p: [0.15, 0.6, 0.25, 0] },
    { cutoff: "2026-07-19T15:00:00-04:00", stage: "Final", matches: [], p: [0, 1, 0, 0] },
  ],
};

test("pickContenders: highest peaks first", () => {
  assert.deepEqual(pickContenders(toy, 2), [1, 0]);
  assert.deepEqual(pickContenders(toy, 4), [1, 0, 2, 3]);
});

test("stageSpans: contiguous runs with inclusive index ranges", () => {
  assert.deepEqual(stageSpans(toy.points), [
    { stage: "Group stage", from: 0, to: 1 },
    { stage: "Round of 32", from: 2, to: 2 },
    { stage: "Final", from: 3, to: 3 },
  ]);
});

test("pointIndexAt: the last checkpoint at or before the cutoff", () => {
  assert.equal(pointIndexAt(toy.points, null), null);
  assert.equal(pointIndexAt(toy.points, "2026-06-11T13:00:00-06:00"), 1);   // inclusive
  assert.equal(pointIndexAt(toy.points, "2026-06-20T12:00:00-04:00"), 1);
  assert.equal(pointIndexAt(toy.points, "2026-06-01T12:00:00Z"), 0);
  assert.equal(pointIndexAt(toy.points, "2026-08-01T00:00:00Z"), 3);
});

test("biggestSwings: largest absolute moves, with before/after", () => {
  const [top, next] = biggestSwings(toy, 2);
  assert.deepEqual(top, { team: "B", at: 3, delta: 0.4, before: 0.6, after: 1 });
  assert.equal(next.team, "A");
  assert.ok(Math.abs(next.delta + 0.35) < 1e-12);
});

test("fmtOdds: one decimal, exact ends", () => {
  assert.equal(fmtOdds(1), "100%");
  assert.equal(fmtOdds(0), "0%");
  assert.equal(fmtOdds(0.0004), "<0.1%");
  assert.equal(fmtOdds(0.15432), "15.4%");
  assert.equal(fmtOdds(0.999), "99.9%");
});
