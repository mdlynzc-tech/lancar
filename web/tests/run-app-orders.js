// The rush morning again, with a share of the orders placed on the app, run three ways on the same
// customers: two crews with no Lancar, and Lancar. Run from the repo root: node web/tests/run-app-orders.js
// Writes results/before-after-app.json. results/before-after.json is the earlier walk-in-only study.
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

const SHARE = ctx.LancarSim.APP_SHARE, TILL = ctx.LancarRules.TILL_SPARE_AT, ACK_S = 8, MINUTES = 180;
// The rules were chosen on mornings 1 to 30. Mornings 91 to 120 had never been run before this
// script first ran them, once, with the rules frozen.
const tuningSeeds = Array.from({ length: 30 }, (_, i) => i + 1);
const holdoutSeeds = Array.from({ length: 30 }, (_, i) => i + 91);
const forecast = JSON.parse(fs.readFileSync(path.join(root, "web", "data", "forecast.json"), "utf8"));
const rateCurve = forecast.rows.filter((r) => r.date === "2026-12-09" && r.scenario === "base");

const ARMS = {
  bar_first: { alerts: false },
  rounds: { alerts: false, roundsAlways: true },
  lancar: { alerts: true, tillSpareAt: TILL }
};
const KEYS = ["lost", "walkouts", "turned_away", "wait_min_avg", "drink_min_avg", "app_wait_min_avg", "dirty_table_min", "standing_min", "served", "app_served"];

function quantile(sorted, q) { const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos); return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo); }
function summarise(rows, keys) {
  const out = {};
  keys.forEach((k) => {
    if (rows[0][k] === undefined) return;
    const v = rows.map((r) => r[k]).sort((a, b) => a - b);
    out[k] = { median: Math.round(quantile(v, 0.5) * 100) / 100, p25: Math.round(quantile(v, 0.25) * 100) / 100, p75: Math.round(quantile(v, 0.75) * 100) / 100, min: v[0], max: v[v.length - 1] };
  });
  return out;
}
function runArm(seeds, arm, opts) {
  return seeds.map((seed) => {
    const m = ctx.LancarRuns.runOne(Object.assign({ seed, minutes: MINUTES, scenario: "rush", plan: false, ackDelayS: ACK_S, rateCurve, rounds: true, onlineShare: SHARE }, opts || {}, arm));
    m.seed = seed;
    return m;
  });
}
function against(lancar, base) {
  const c = { lower: 0, higher: 0, same: 0 };
  lancar.forEach((m, i) => { if (m.lost < base[i].lost) c.lower++; else if (m.lost > base[i].lost) c.higher++; else c.same++; });
  return c;
}
function study(seeds, opts, arms, keepRuns) {
  const runs = {}, out = { summary: {}, lancar_lost_against: {} };
  Object.keys(arms).forEach((id) => { runs[id] = runArm(seeds, arms[id], opts); out.summary[id] = summarise(runs[id], KEYS.concat(arms[id].alerts ? ["alerts", "dispatches"] : [])); });
  ["bar_first", "rounds"].forEach((id) => { if (runs[id] && runs.lancar) out.lancar_lost_against[id] = against(runs.lancar, runs[id]); });
  if (keepRuns) out.runs = runs;
  return out;
}

const out = {
  source: "simulated",
  what: "A rush morning with a share of the orders placed on the app. 30 seeded runs; each seed is one fixed list of customers, run three ways.",
  window: "07:30 to 10:30 simulated time; the rush starts at 08:10",
  arrivals: "hourly orders from web/data/forecast.json (" + forecast.source + "), Wednesday, normal day. App orders are a share of these orders, not extra ones.",
  app_share: SHARE,
  app_share_source: "Starbucks Card, Loyalty & Mobile Dashboard, updated 7 July 2026: Mobile Order Transactions as % of Total Transactions, U.S. company-operated stores, Q3 FY26, 33%. https://s203.q4cdn.com/326826266/files/doc_financials/2026/q3/Q3-FY26-Digital-IR-Dashboard.pdf . It is one chain in one country; the sensitivity runs use other shares.",
  ack_delay_s: ACK_S,
  arms: {
    bar_first: "No Lancar. The floater helps on the bar and walks the tables every 10 minutes only when the bar is not behind.",
    rounds: "No Lancar. The floater walks the tables every 10 minutes whatever the bar is doing.",
    lancar: "Lancar's alerts. For tables it sends whoever the shop can best spare: the till person while " + TILL + " or fewer are queueing (the counter pauses), else the floater, else one barista."
  },
  assumptions: [
    "Everything is simulated: the customers, the crew, the tables, the cameras and the ordering system. No real shop was measured.",
    "An app order reaches the bar 3 to 8 minutes before its customer walks in. That lead time is set by hand.",
    "An app customer walks straight to pick-up, and sits in as often as a walk-in customer does (half of them). The takeaway-only run in `sensitivity` drops that.",
    "The bar makes counter and app orders in the order they arrive. It has room for two baristas and one helper.",
    "While the till person is away the counter takes no orders; the customer already ordering finishes first.",
    "The rush multiplies arrivals by 2.5 for 25 minutes from 08:10; its size is chosen by hand.",
    "A customer gives up after 8 minutes standing without a table. A newcomer who finds 14 or more people queueing does not join.",
    "The crew member taps On it " + ACK_S + " seconds after the alert (assumed until measured on a real phone).",
    "The queue length at which the counter may pause (" + TILL + ") was chosen on mornings 1 to 30: 2, 4 and 8 lost about the same number of customers, and 4 was kept as the longest queue we would ask to wait. The floor manager's one forecast setting (tables kept spare over the forecast: 0) was chosen on mornings 2001 to 2300."
  ],
  metrics: {
    lost: "walkouts plus turned_away: customers the shop lost",
    walkouts: "people who gave up after 8 minutes without a table",
    turned_away: "people who found 14 or more queueing and did not join",
    wait_min_avg: "counter customers: minutes from joining the queue to reaching the till, average",
    drink_min_avg: "counter customers: minutes from ordering to drink in hand, average",
    app_wait_min_avg: "app customers: minutes from walking in to drink in hand, average",
    dirty_table_min: "table-minutes spent dirty",
    standing_min: "person-minutes spent standing with a drink and no table",
    served: "drinks handed over",
    app_served: "of those, ordered on the app"
  }
};

out.tuning_seeds_1_30 = study(tuningSeeds, {}, Object.assign({}, ARMS, {
  lancar_floater_first: { alerts: true },
  lancar_till_2: { alerts: true, tillSpareAt: 2 },
  lancar_till_8: { alerts: true, tillSpareAt: 8 }
}), false);
out.tuning_seeds_1_30.note = "Mornings 1 to 30, used to choose the rules. lancar_floater_first is the earlier rule (the till person never moves). The floor manager's one forecast setting (tables kept spare over the forecast: 0) was chosen on mornings 2001 to 2300.";

out.holdout_seeds_91_120 = study(holdoutSeeds, {}, Object.assign({}, ARMS, { lancar_floater_first: { alerts: true } }), true);
out.holdout_seeds_91_120.note = "Mornings 91 to 120. Never run before the rules were frozen, then run once. Quote these.";

out.sensitivity = {
  note: "Mornings 91 to 120 again with one assumption changed each time. Not used to choose anything.",
  app_share_20: study(holdoutSeeds, { onlineShare: 0.2 }, ARMS, false),
  app_share_50: study(holdoutSeeds, { onlineShare: 0.5 }, ARMS, false),
  app_takeaway_only: study(holdoutSeeds, { appDineIn: 0 }, ARMS, false),
  no_rush: study(holdoutSeeds, { scenario: undefined }, ARMS, false)
};
out.walk_in_only = "results/before-after.json: the same shop with every customer ordering at the counter (the first version of this study).";

fs.writeFileSync(path.join(root, "results", "before-after-app.json"), JSON.stringify(out, null, 1) + "\n");
const h = out.holdout_seeds_91_120;
Object.keys(h.summary).forEach((id) => console.log(id.padEnd(22), KEYS.filter((k) => h.summary[id][k]).map((k) => k.replace("_min_avg", "").replace("_table_min", "") + " " + h.summary[id][k].median).join(" | ")));
console.log("lancar lost against", JSON.stringify(h.lancar_lost_against));
Object.keys(out.sensitivity).filter((k) => k !== "note").forEach((k) => {
  const s = out.sensitivity[k].summary;
  console.log(k.padEnd(18), ["bar_first", "rounds", "lancar"].map((id) => id + ": lost " + s[id].lost.median + " drink " + s[id].drink_min_avg.median + " order " + s[id].wait_min_avg.median).join(" | "), JSON.stringify(out.sensitivity[k].lancar_lost_against));
});
console.log("wrote results/before-after-app.json");
