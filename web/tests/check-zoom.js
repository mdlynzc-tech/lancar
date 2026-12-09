// Headless checks for the Zoom out board. Run from the repo root: node web/tests/check-zoom.js
// zoom.js is loaded into a bare context with the page's data files. Only the pure functions run.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail !== undefined ? "  -> " + detail : ""));
  if (!ok) failed++;
}
const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-9);
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

// 1. Loads with no document, beside the page's own data scripts.
const ctx = { console };
ctx.window = ctx;
vm.createContext(ctx);
let threw = null;
try {
  for (const f of ["web/data/bundle.js", "web/js/plan.js", "web/next/data/forecast-why.js", "web/next/js/zoom.js"]) vm.runInContext(read(f), ctx, { filename: f });
} catch (e) { threw = e.message; }
check("loads without a document", threw === null, threw || "ok");
check("no document used", typeof ctx.document === "undefined");
const Z = ctx.LancarZoom, D = ctx.LancarData, W = ctx.LancarWhy;
check("one global LancarZoom with board and live", !!(Z && Z.board && Z.live));

// 2. The demo day is the one the Forecast sheet and the why file use.
const sheets = read("web/next/js/sheets.js");
const sheetDate = /var DEMO_DATE = "([^"]+)"/.exec(sheets)[1];
check("demo date equals sheets.js", Z.DEMO_DATE === sheetDate, Z.DEMO_DATE + " / " + sheetDate);
check("demo date equals LancarWhy.date", Z.DEMO_DATE === W.date);

// 3. Every board figure equals its source, for each scenario in the file.
const scenarios = [...new Set(D.forecast.rows.filter((r) => r.date === Z.DEMO_DATE).map((r) => r.scenario))];
check("forecast has a base scenario", scenarios.includes("base"), scenarios.join(","));
for (const sc of scenarios) {
  const B = Z.board(D, W, sc);
  const rows = D.forecast.rows.filter((r) => r.date === Z.DEMO_DATE && r.scenario === sc).sort((a, b) => a.hour - b.hour);
  const max = Math.max(...rows.map((r) => r.orders));
  const peakRow = rows.find((r) => r.orders === max); // first hour with the max
  check(sc + ": rows are the file's rows for the day", B.rows.length === rows.length && B.rows.every((r, i) => r.orders === rows[i].orders && r.hour === rows[i].hour));
  check(sc + ": peak orders = max of rows", B.peak.orders === max, B.peak.orders + " / " + max);
  check(sc + ": peak hour and band from that row", B.peak.hour === peakRow.hour && B.peak.low === peakRow.low && B.peak.high === peakRow.high, JSON.stringify(B.peak));
  const total = rows.reduce((t, r) => t + r.orders, 0);
  check(sc + ": day total = sum of rows", B.total === total, B.total + " / " + total);
  const crew = D.roster.rows.find((r) => r.scenario === sc && r.hour === peakRow.hour);
  check(sc + ": crew at peak = roster row", !!crew && B.crew.needed === crew.crew_needed && B.crew.planned === crew.crew_planned && B.crew.part_timers === crew.part_timers, JSON.stringify(B.crew));
  check(sc + ": shares sum to 1", near(B.shares.reduce((t, x) => t + x.share, 0), 1, 1e-9));
  check(sc + ": share of each hour = orders / total", B.shares.every((x, i) => near(x.share, rows[i].orders / total)));
  const rush = D.report.decision.rush_level;
  check(sc + ": rush hours are the rows at or over the rush level", JSON.stringify(B.rushHours) === JSON.stringify(rows.filter((r) => r.orders >= rush).map((r) => r.hour)), B.rushHours.join(","));
  const d = D.report.decision;
  check(sc + ": test card = the report's fields", B.test.days === D.report.test_days && B.test.flagged === d.model.rush_hours_flagged && B.test.rush_hours === d.model.rush_hours &&
    B.test.baseline_flagged === d.baseline_last_week.rush_hours_flagged, JSON.stringify(B.test));
}
check("rush level matches LancarPlan.RUSH and the report", ctx.LancarPlan.RUSH === D.report.decision.rush_level);
const mall = scenarios.includes("mall_event") ? Z.board(D, W, "mall_event") : null;
if (mall) check("mall event carries the file's own note", mall.note === D.forecast.note_mall_event && /did not learn/.test(mall.note));
check("unknown scenario gives no board", Z.board(D, W, "nope") === null);

// 4. The why rows are LancarWhy's own terms for the hour asked.
const w8 = Z.whyRows(W, 8), src8 = W.hours.find((h) => h.hour === 8);
check("why rows for 08:00 are the file's terms", w8.orders === src8.orders && w8.terms[0][1] === src8.time_of_day && w8.terms[1][1] === src8.weekday && w8.terms[2][1] === src8.recent && w8.terms[3][1] === src8.trend);

// 5. Live figures: forecast for the span and the counts by hour.
const base = Z.board(D, W, "base").rows;
const r7 = base.find((r) => r.hour === 7), r8 = base.find((r) => r.hour === 8);
const open = 7.5 * 3600, now = 8.5 * 3600;
check("forecast 07:30 to 08:30 = half of 07 + half of 08", near(Z.forecastBetween(base, open, now), r7.orders / 2 + r8.orders / 2));
// counts start 20 min after opening (the page's warm-up), then tick
const samples = [{ s: 7.5 * 3600 + 1200, n: 10 }, { s: 7.9 * 3600, n: 14 }, { s: 8 * 3600, n: 17 }, { s: 8.2 * 3600, n: 25 }, { s: 8.5 * 3600, n: 33 }];
const L = Z.live({ rows: base, openS: open, nowS: now, samples });
check("so far = the latest count", L.soFar === 33);
check("expected = forecast for the same span", near(L.expected, r7.orders / 2 + r8.orders / 2));
check("pct = (so far - expected) / expected", near(L.pct, (33 - L.expected) / L.expected * 100));
const h7 = L.hour(7), h8 = L.hour(8);
check("hour 07: counted from opening, partial", h7 && h7.n === 17 && h7.partial === true, JSON.stringify(h7));
check("hour 08: in progress, partial", h8 && h8.n === 16 && h8.partial === true, JSON.stringify(h8));
check("this hour = the hour in progress", L.thisHour === 16);
const L2 = Z.live({ rows: base, openS: 6 * 3600, nowS: now, samples });
check("an hour the page did not hear is left out, not guessed", L2.hour(6) === null && L2.hour(7) === null && !!L2.hour(8), JSON.stringify(L2.hours));
check("no counts gives no live figures", Z.live({ rows: base, openS: open, nowS: now, samples: [] }) === null);

// 6. Like for like: over 30 mornings with no rush, the live count and "forecast by now" agree on
// average. The page's default morning: opens 07:30, default crew, one order in three on the app.
// Tolerance 4%: one morning's ratio spreads about 11% after 3 hours (Poisson arrivals), so the mean
// of 30 has a standard error near 2%, and 4% is two standard errors. The old count (queue joins plus
// app orders, which are placed before the customer walks in) ran 3 to 11% high.
for (const f of ["web/js/rng.js", "web/js/bus.js", "web/js/sim.js"]) vm.runInContext(read(f), ctx, { filename: f });
const S = ctx.LancarSim;
function morning(seed, rush, minutes) {
  const bus = ctx.LancarBus.create(); let last = null;
  bus.subscribe("zone-state", (m) => { last = m; });
  const sim = S.create({ seed, bus, crew: S.defaultCrew(S.DEFAULT_START_S), startS: S.DEFAULT_START_S, rateCurve: base, onlineShare: S.APP_SHARE });
  for (let i = 0; i < minutes * 30; i++) { if (rush && i === 10 * 30) sim.scenario("rush"); sim.step(); }
  const n = Z.arrivals(last.zones, sim.state(), sim.metrics());
  return n / Z.forecastBetween(base, S.DEFAULT_START_S, sim.state().now_s) - 1;
}
const mean = (a) => a.reduce((t, x) => t + x, 0) / a.length;
const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
const calm = mean(seeds.map((sd) => morning(sd, false, 180)));
check("30 mornings, no rush, 180 min: mean arrivals against forecast within 4%", Math.abs(calm) <= 0.04, (calm * 100).toFixed(1) + "%");
const calm60 = mean(seeds.map((sd) => morning(sd, false, 60)));
check("30 mornings, no rush, 60 min: within 4%", Math.abs(calm60) <= 0.04, (calm60 * 100).toFixed(1) + "%");
const rushed = mean(seeds.map((sd) => morning(sd, true, 60)));
check("30 mornings, Sudden rush at 07:40, 60 min: clearly above (over +25%)", rushed > 0.25, (rushed * 100).toFixed(1) + "%");
check("percentage hidden while the forecast so far is under 20", Z.live({ rows: base, openS: open, nowS: open + 600, samples: [{ s: open + 600, n: 9 }] }).pct === null);

// 6. None of the mockup's placeholder figures is in zoom.js.
const src = read("web/next/js/zoom.js");
for (const p of [/\b99\b/, /\b960\b/, /\b104\b/, /\b1,008\b/, /\b7\.5\b/, /\b5\.3\b/, /\b14 \(9 to 19\)/, /\b13:00\b/, /\b88 to 117\b/, /MAPE/]) {
  check("no placeholder " + p, !p.test(src));
}
check("no network requests in zoom.js", !/fetch\(|XMLHttpRequest|https?:\/\//.test(src.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "")));
check("no revised forecast line", !/revised/i.test(src));

console.log(failed ? failed + " CHECK(S) FAILED" : "ALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
