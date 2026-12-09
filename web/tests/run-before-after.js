// Repeated runs with and without Lancar on the same customers.
// Run from the repo root: node web/tests/run-before-after.js [ackDelaySeconds]
// Writes results/before-after.json. Same seed = same arrival list in every arm.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
const ctx = { console, Math, Date, JSON };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ["rng.js", "bus.js", "sim.js", "rules.js", "link.js", "runs.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, "web", "js", f), "utf8"), ctx, { filename: f });
}

const ackDelayS = process.argv[2] ? Number(process.argv[2]) : 8;
const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
// The thresholds were tuned on seeds 1 to 30. Seeds 61 to 90 were run once afterwards and never tuned on;
// 31 to 60 were looked at under earlier settings, so they are kept but flagged as seen before.
const holdoutSeeds = Array.from({ length: 30 }, (_, i) => i + 61);
const seenSeeds = Array.from({ length: 30 }, (_, i) => i + 31);
const MINUTES = 180; // 07:30 to 10:30, across the forecast morning rush
const forecast = JSON.parse(fs.readFileSync(path.join(root, "web", "data", "forecast.json"), "utf8"));
const rateCurve = forecast.rows.filter((r) => r.date === "2026-12-09" && r.scenario === "base");
const out = {
  source: "simulated",
  what: "30 seeded runs per scenario. Each seed is one fixed list of customers, run five ways: " +
    "without Lancar, live alerts only, roster plan only (one extra part-timer), both, and crew_order_point " +
    "(no Lancar, but the crew opens a second order point by itself on the floater's round).",
  window: "07:30 to 10:30 simulated time; the scenario starts at 08:10",
  arrivals: "hourly orders from web/data/forecast.json (" + forecast.source + "), Wednesday, normal day",
  ack_delay_s: ackDelayS,
  ack_delay_note: "Seconds between the alert and the crew member's tap. Replace with the value measured on the real phone.",
  headline: "rush/table_rounds",
  how_to_read: "Quote rush/table_rounds. The no_rounds runs assume a crew that never checks the tables on its own; " +
    "they are an upper bound kept for sensitivity and should not be quoted as the result.",
  rule_variant: {
    predictive: false,
    note: "Threshold-only, the rules' default: an alert goes out once its condition has held for 30 seconds. The predictive variant " +
      "(also alert when the trend says the spill is minutes away) is off; holdout_seeds_61_90.predictive_check compares the two."
  },
  assumptions: [
    "Everything is simulated: the customers, the crew, the tables and the sensors. No real shop was measured.",
    "Arrivals follow the stand-in forecast built from a public coffee-shop sales dataset, which peaks in the morning (08:00 to 10:00), not at lunch.",
    "The rush scenario multiplies arrivals from 08:10; the size of the rush is chosen by hand.",
    "A customer gives up after 8 minutes standing without a table.",
    "A customer who arrives when 14 or more people are queueing (6 of them out in the walkway) does not join.",
    "A crew member taking orders along the queue serves a second order point with a handheld. After at least 1 minute they " +
      "go back to their station when the queue is down to 2 or the bar has 6 drinks not yet started; never more than 20 minutes.",
    "Only the floater is sent to take orders, and the last barista at the bar is never sent anywhere.",
    "Sending a crew member to clear tables or take orders takes them off the bar or the floor for as long as it takes.",
    "The crew member taps On it " + ackDelayS + " seconds after the alert (assumed until measured on a real phone).",
    "The roster plan arm adds one part-timer for the whole window."
  ],
  metrics: {
    served: "drinks handed over",
    wait_min_avg: "minutes from joining the queue to reaching the till, average",
    drink_min_avg: "minutes from ordering to drink in hand, average",
    dirty_table_min: "table-minutes spent dirty",
    standing_min: "person-minutes spent standing with a drink and no table",
    walkouts: "people who gave up after 8 minutes without a table",
    turned_away: "people who found 14 or more queueing and did not join",
    lost: "turned_away plus walkouts: customers the shop lost"
  },
  scenarios: {}
};
// How attentive the crew already are without Lancar is an assumption, so both ends are run:
//   table_rounds: a floater walks the tables every 10 minutes unless the bar is behind;
//   no_rounds:    nobody walks the floor on a schedule; tables are cleared only when the shop is idle.
out.crew_habit = {
  table_rounds: "a floater walks the tables every 10 minutes unless the bar is behind (the crew_order_point arm also takes orders on that round when the queue is past the door)",
  no_rounds: "nobody walks the floor on a schedule; tables are cleared only when the queue and the bar are empty"
};
for (const [scenario, rounds] of [["rush", true], ["rush", false], [undefined, true], [undefined, false]]) {
  const r = ctx.LancarRuns.compare({ seeds, minutes: MINUTES, scenario, ackDelayS, rateCurve, rounds });
  const key = r.scenario + (rounds ? "/table_rounds" : "/no_rounds");
  out.scenarios[key] = { summary: r.summary, seeds_better_than_without: r.seeds_better_than_without, runs: r.runs };
  console.log("\n" + key + " (median of " + seeds.length + " seeds)");
  const arms = Object.keys(r.summary);
  console.log("".padEnd(18) + arms.map((a) => a.padEnd(17)).join(""));
  for (const k of ctx.LancarRuns.KEYS) {
    console.log(k.padEnd(18) + arms.map((a) => String(r.summary[a][k].median).padEnd(17)).join(""));
  }
}
// The headline scenario on seeds the thresholds were never tuned on, and the other rule variant on the same seeds.
const ho = ctx.LancarRuns.compare({ seeds: holdoutSeeds, minutes: MINUTES, scenario: "rush", ackDelayS, rateCurve, rounds: true });
const seen = ctx.LancarRuns.compare({ seeds: seenSeeds, minutes: MINUTES, scenario: "rush", ackDelayS, rateCurve, rounds: true });
const other = ctx.LancarRuns.compare({ seeds: holdoutSeeds, minutes: MINUTES, scenario: "rush", ackDelayS, rateCurve, rounds: true, predictive: true });
const tally = (a, b, k) => ({
  better: b.filter((m, i) => m[k] < a[i][k]).length, same: b.filter((m, i) => m[k] === a[i][k]).length, worse: b.filter((m, i) => m[k] > a[i][k]).length
});
out.holdout_seeds_61_90 = {
  note: "rush/table_rounds on seeds 61 to 90. The thresholds were tuned on seeds 1 to 30 only and these seeds were run once afterwards. The floor manager's one forecast setting (tables kept spare over the forecast: 0) was chosen on mornings 2001 to 2300.",
  summary: ho.summary, seeds_better_than_without: ho.seeds_better_than_without, runs: ho.runs,
  predictive_check: {
    variant: "predictive",
    summary: { alerts_only: other.summary.alerts_only },
    alerts_only_against_the_variant_used: { lost: tally(ho.runs.alerts_only, other.runs.alerts_only, "lost"), drink_min_avg: tally(ho.runs.alerts_only, other.runs.alerts_only, "drink_min_avg") }
  }
};
out.seen_before_seeds_31_60 = {
  note: "rush/table_rounds on seeds 31 to 60. Not a clean hold-out: these seeds were looked at while earlier settings were chosen.",
  summary: seen.summary, seeds_better_than_without: seen.seeds_better_than_without
};
console.log("\nholdout rush/table_rounds, seeds 61 to 90 (median)");
console.log("".padEnd(18) + Object.keys(ho.summary).map((a) => a.padEnd(17)).join("") + "alerts_only predictive");
for (const k of ctx.LancarRuns.KEYS) {
  console.log(k.padEnd(18) + Object.keys(ho.summary).map((a) => String(ho.summary[a][k].median).padEnd(17)).join("") + other.summary.alerts_only[k].median);
}

// What if the link between the shop and Lancar is slow or patchy? Same customers, live alerts only.
const links = ctx.LancarLink.PRESETS;
const lw = ctx.LancarRuns.compareLinks({ seeds, minutes: MINUTES, scenario: "rush", ackDelayS, rateCurve, rounds: true, links });
// The fast link must change nothing: per seed, the same numbers as the runs with no link in between.
const noLink = out.scenarios["rush/table_rounds"].runs.alerts_only;
const same = lw.runs.lane.filter((m, i) => ctx.LancarRuns.KEYS.every((k) => m[k] === noLink[i][k])).length;
console.log("\nfast link equals no link in " + same + " of " + seeds.length + " seeds");
if (same !== seeds.length) { console.error("FAIL: the fast link changed the outcome"); process.exitCode = 1; }
out.link_what_if = {
  note: "Simulated. The link settings are assumptions, not measurements of any network. Rush scenario, table_rounds habit, live alerts only.",
  how_to_read: "On the shared link the first alert goes out later (compare first_alert_s, seconds since midnight). " +
    "The change in standing time and dirty-table time is small and inside the run-to-run spread, so neither is a headline number: " +
    "the case for 5G here is a link that is the shop's own and quick to install, not raw speed.",
  links, summary: lw.summary, runs: lw.runs
};
console.log("\nlink what-if (median of " + seeds.length + " seeds)");
for (const k of ["standing_min", "walkouts", "dirty_table_min", "alerts", "first_alert_s"]) {
  console.log(k.padEnd(18) + Object.keys(links).map((n) => (n + " " + lw.summary[n][k].median).padEnd(20)).join(""));
}
fs.writeFileSync(path.join(root, "results", "before-after.json"), JSON.stringify(out, null, 1) + "\n");
console.log("\nwrote results/before-after.json");
