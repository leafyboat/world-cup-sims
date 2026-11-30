#!/usr/bin/env node
/*
 * build_title_odds.mjs: writes site/data/title_odds.json, the data behind the
 * 🏆 Title race chart.
 *
 * Re-runs the full simulation as of every played match (the time machine's
 * filter) and records each team's title odds. Uses the site's own sim count
 * and seed (100k, seed 42), so a chart point equals what the time machine
 * shows at that match. Takes a few minutes. Re-run whenever results.json
 * changes:
 *
 *   node scripts/build_title_odds.mjs
 */

import { readFileSync, writeFileSync } from "node:fs";
import { computeTitleOdds } from "../site/js/title-odds.js";

const root = new URL("../site/data/", import.meta.url);
const tournament = JSON.parse(readFileSync(new URL("tournament.json", root)));
const results = JSON.parse(readFileSync(new URL("results.json", root)));

const started = Date.now();
const data = computeTitleOdds(tournament, results, {
  nSims: 100000,
  seed: 42,
  onPoint: (i, n) => process.stderr.write(`\rcheckpoint ${i}/${n}`),
});
process.stderr.write("\n");

// One point per line keeps the file readable and its diffs small.
const lines = data.points.map((pt) => "    " + JSON.stringify(pt));
const json = [
  "{",
  `  "nSims": ${data.nSims},`,
  `  "seed": ${data.seed},`,
  `  "results_fetched_at": ${JSON.stringify(results.fetched_at ?? null)},`,
  `  "teams": ${JSON.stringify(data.teams)},`,
  `  "points": [`,
  lines.join(",\n"),
  "  ]",
  "}",
  "",
].join("\n");
writeFileSync(new URL("title_odds.json", root), json);
console.log(`wrote ${data.points.length} checkpoints in ${((Date.now() - started) / 1000).toFixed(0)}s`);
