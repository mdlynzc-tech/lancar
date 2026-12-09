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

// 5b. The text the board shows, rebuilt here from the files, for both scenarios and a few live states.
const pad2 = (n) => String(n).padStart(2, "0"), HH = (h) => pad2(h) + ":00", HHMM = (x) => pad2(Math.floor(x / 3600)) + ":" + pad2(Math.floor(x % 3600 / 60));
// Run on the real files and on a changed copy, so a figure typed into zoom.js cannot pass by luck.
function textChecks(D, W, tag) {
const rep = D.report, dd = rep.decision;
for (const sc of scenarios) {
  const rows = D.forecast.rows.filter((r) => r.date === Z.DEMO_DATE && r.scenario === sc);
  const baseRowsX = D.forecast.rows.filter((r) => r.date === Z.DEMO_DATE && r.scenario === "base");
  const max = Math.max(...rows.map((r) => r.orders)), pk = rows.filter((r) => r.orders === max).sort((p, q) => p.hour - q.hour)[0];
  const total = rows.reduce((t, r) => t + r.orders, 0), baseTotal = baseRowsX.reduce((t, r) => t + r.orders, 0);
  const crew = D.roster.rows.find((r) => r.scenario === sc && r.hour === pk.hour);
  const T = Z.text(Z.board(D, W, sc), null, 8.25 * 3600);
  check(sc + " text: peak", T.peak === String(max) && T.peakD === HH(pk.hour) + " · band " + pk.low + " to " + pk.high, T.peak + " | " + T.peakD);
  check(sc + " text: total", T.total === String(total) && (sc === "base" ? T.totalD === "" : T.totalD === (total - baseTotal > 0 ? "+" : "") + (total - baseTotal) + " vs normal day"), T.total + " | " + T.totalD);
  check(sc + " text: crew", T.crew === String(crew.crew_needed) && T.crewD.startsWith(crew.crew_planned + " planned") && (crew.part_timers ? T.crewD.includes("+ " + crew.part_timers + " part-timer") : true), T.crew + " | " + T.crewD);
  check(sc + " text: test card", T.test === String(dd.model.rush_hours_flagged) && T.testU === "of " + dd.model.rush_hours &&
    T.testD === rep.test_days + " test days · last week's copy " + dd.baseline_last_week.rush_hours_flagged + " · false alarms " + dd.model.rush_false_alarms + " vs " + dd.baseline_last_week.rush_false_alarms, T.testD);
  check(sc + " text: band", T.chartHint === Math.round(rep.band_coverage * 10) + " in 10 band", T.chartHint);
  const r8 = rows.find((r) => r.hour === 8);
  check(sc + " text: now badge", T.badgeNow === "now 08:15 · forecast " + r8.orders + " this hour", T.badgeNow);
  if (sc === "base") {
    const w = W.hours.find((h) => h.hour === 8);
    const want = [["Average hour", W.average_hour.toFixed(2)], ["Time of day", "× " + w.time_of_day.toFixed(2)], [W.weekday, "× " + w.weekday.toFixed(2)],
      ["Recent weeks", "× " + w.recent.toFixed(2)], ["Six-month growth", "× " + w.trend.toFixed(2)]];
    check("base text: why rows are LancarWhy's terms for the clock's hour", JSON.stringify(T.whyRows) === JSON.stringify(want) && T.whyHead === "Why " + w.orders + " orders at 08:00", JSON.stringify(T.whyRows));
  } else {
    const changed = rows.filter((r) => r.orders !== baseRowsX.find((b) => b.hour === r.hour).orders).map((r) => r.hour).sort((a, b) => a - b);
    const want = [["Normal day", String(baseTotal)], ["Mall event, " + HH(changed[0]) + " to " + HH(changed[changed.length - 1] + 1), (total - baseTotal > 0 ? "+" : "") + (total - baseTotal)]];
    check(sc + " text: why shows the change between the two forecasts, not base terms", JSON.stringify(T.whyRows) === JSON.stringify(want), JSON.stringify(T.whyRows));
  }
}
}
textChecks(D, W, "files");
const D2 = JSON.parse(JSON.stringify(D)), W2 = JSON.parse(JSON.stringify(W));
D2.forecast.rows.forEach((r) => { r.orders += (r.hour % 3) + 2; r.low += 1; r.high += 3; });
D2.roster.rows.forEach((r) => { r.crew_needed += 1; r.crew_planned += 2; r.part_timers += 1; });
Object.assign(D2.report, { test_days: D.report.test_days + 3, band_coverage: 0.62 });
const d2 = D2.report.decision; d2.model.rush_hours_flagged += 2; d2.model.rush_hours += 5; d2.model.rush_false_alarms += 4; d2.baseline_last_week.rush_hours_flagged += 1; d2.baseline_last_week.rush_false_alarms += 3;
W2.average_hour += 1.11; W2.weekday = "Thursday"; W2.hours.forEach((h) => { h.orders += 2; h.time_of_day += 0.13; h.recent += 0.02; });
D2.forecast.note_mall_event = D.forecast.note_mall_event + " Changed copy.";
const failedBefore = failed;
textChecks(D2, W2, "changed copy");
check("text follows a changed copy of the data (no figure typed in)", failed === failedBefore);
// live states, always against the normal-day rows
const dash = read("web/js/dashboard.js");
check("chance rule equals dashboard.js ARRIVALS_MIN_GAP", Z.ARRIVALS_MIN_GAP === +/var ARRIVALS_MIN_GAP = (\d+)/.exec(dash)[1]);
const bB = Z.board(D, W, "base"), bM = Z.board(D, W, "mall_event");
const fc = (a, b) => base.reduce((t, r) => { const x = Math.max(r.hour * 3600, a), y = Math.min((r.hour + 1) * 3600, b); return y > x ? t + r.orders * (y - x) / 3600 : t; }, 0);
function state(n, nowS) { return Z.live({ rows: base, openS: open, nowS, samples: [{ s: open + 1200, n: 1 }, { s: nowS, n }] }); }
const e9 = fc(open, 9 * 3600);
const Lhi = state(Math.round(e9 * 1.3), 9 * 3600), Tl = Z.text(bB, Lhi, 9 * 3600);
check("live text: whole-percent gap against the normal-day forecast", Tl.liveVal === "+" + Math.round((Math.round(e9 * 1.3) - e9) / e9 * 100) + "%", Tl.liveVal);
check("live text: total line", Tl.totalNow === Math.round(e9 * 1.3) + " arrived · forecast " + Math.round(e9) + " by 09:00", Tl.totalNow);
const Lin = state(Math.round(e9) + 1, 9 * 3600);
check("live text: a gap under the chance rule reads in line", Z.text(bB, Lin, 9 * 3600).liveVal === "in line");
const e750 = fc(open, open + 1200 + 600), Lsmall = state(9, open + 1800);
check("live text: under 20 forecast shows two counts, no percent", Z.text(bB, Lsmall, open + 1800).liveVal === "9 against " + Math.round(fc(open, open + 1800)));
check("live text: hidden while the Mall event forecast chip is on", Z.text(bM, Lhi, 9 * 3600).liveVal === null && Z.text(bM, Lhi, 9 * 3600).totalNow === null);
// the peak line around the peak hour, and the why card outside the forecast's hours
const pkH = bB.peak.hour, pkEnd = (pkH + 1) * 3600;
const lateOpen = Z.live({ rows: base, openS: pkEnd + 1800, nowS: pkEnd + 7200, samples: [{ s: pkEnd + 1800, n: 0 }, { s: pkEnd + 7200, n: 30 }] });
check("peak line: shop opened after the peak hour", Z.text(bB, lateOpen, pkEnd + 7200).peakNow === "peak before opening");
const early = Z.live({ rows: base, openS: (pkH - 1) * 3600, nowS: pkH * 3600 - 600, samples: [{ s: (pkH - 1) * 3600 + 60, n: 1 }, { s: pkH * 3600 - 600, n: 20 }] });
check("peak line: before the peak hour", Z.text(bB, early, pkH * 3600 - 600).peakNow === "peak hour ahead");
const gap = Z.live({ rows: base, openS: (pkH - 1) * 3600, nowS: pkEnd + 600, samples: [{ s: pkEnd + 300, n: 40 }, { s: pkEnd + 600, n: 41 }] });
check("peak line: past the peak hour with no count for it is hidden", Z.text(bB, gap, pkEnd + 600).peakNow === null);
const lastH = base[base.length - 1].hour, late = Z.text(bB, null, (lastH + 1) * 3600 + 2400);
check("why card: no rows and no hour after the forecast day", late.whyRows.length === 0 && late.whyHead === "Why this forecast");
check("liveFor counts against the normal-day rows, also where the mall event differs", near(Z.liveFor(D.forecast, open, 14 * 3600, [{ s: 14 * 3600, n: 5 }]).expected, fc(open, 14 * 3600)));
// arrivals: everyone who walked in, from the counters the shop reports
const zs = [{ id: "queue", people: 3, in_total: 50 }, { id: "pickup", people: 2, in_total: 61 }];
check("arrivals = reached pick-up + in the queue + at the tills + walked on", Z.arrivals(zs, { atTill: {}, order2: null }, { turned_away: 2, app_orders: 30 }) === 61 + 3 + 1 + 0 + 2);

// 5c. The sections below the first screen, each against its source.
vm.runInContext(read("web/next/data/day-grid.js"), ctx, { filename: "day-grid.js" });
const G = ctx.LancarDayGrid;
function moreChecks(D, tag) {
  for (const sc of scenarios) {
    const seats = { seat_a: 12, seat_b: 10 }; // stand-in capacities for the pure function; the page passes the zone-state's own
    const M = Z.more(D, G, sc, seats);
    const gp = Math.max(...G.zones.flatMap((z) => z.people));
    check(tag + " " + sc + ": grid cells = LancarDayGrid people, shade = v / peak", M.grid.zones.every((z, i) => z.cells.every((c, j) => c.v === G.zones[i].people[j] && near(c.a, G.zones[i].people[j] / gp))) && M.grid.days === G.days);
    const sa = G.zones.find((z) => z.id === "seat_a").people, sb = G.zones.find((z) => z.id === "seat_b").people;
    check(tag + " " + sc + ": seats = grid seat_a and seat_b against the capacities passed in", JSON.stringify(M.seats.a) === JSON.stringify(sa) && JSON.stringify(M.seats.b) === JSON.stringify(sb) && M.seats.cap === seats.seat_a + seats.seat_b);
    const ro = D.roster.rows.filter((r) => r.scenario === sc).sort((p, q) => p.hour - q.hour);
    const fr = D.forecast.rows.filter((r) => r.date === Z.DEMO_DATE && r.scenario === sc);
    check(tag + " " + sc + ": roster rows = roster file, orders = forecast", M.roster.length === ro.length && M.roster.every((r, i) => r.hour === ro[i].hour && r.needed === ro[i].crew_needed && r.planned === ro[i].crew_planned && r.part === ro[i].part_timers && r.orders === fr.find((f) => f.hour === r.hour).orders));
    const partH = ro.filter((r) => r.part_timers > 0), partSum = ro.reduce((t, r) => t + r.part_timers, 0);
    const addCards = M.actions.filter((x) => x.kind === "add");
    check(tag + " " + sc + ": part-timer cards cover the roster's part-timer hours", partH.length === 0 ? addCards.length === 0 : addCards.length > 0 && addCards.every((x) => x.body === partSum + " part-timer hour" + (partSum === 1 ? "" : "s") + " to add") && addCards[0].title.startsWith("Add a part-timer, " + HH(partH[0].hour)), JSON.stringify(addCards));
    check(tag + " " + sc + ": roster cells shown = hour, orders, crew needed, change", M.roster.every((r, i) => r.cells[0] === HH(ro[i].hour) && r.cells[1] === String(fr.find((f) => f.hour === ro[i].hour).orders) && r.cells[2] === String(ro[i].crew_needed) && r.cells[3] === ctx.LancarPlan.changeFor(ro[i]).text));
    check(tag + " " + sc + ": seats stack = seat_a + seat_b", M.seats.ab.every((v, i) => near(v, sa[i] + sb[i])));
    const over = ro.reduce((t, r) => t + r.over_rostered, 0), spare = M.actions.find((x) => x.kind === "spare");
    check(tag + " " + sc + ": spare card = the roster's over-rostered hours", over ? spare && spare.body === over + " crew hour" + (over === 1 ? "" : "s") + " more than needed" : !spare, spare && spare.body);
    const busy = M.actions.find((x) => x.kind === "busy"), bz = ctx.LancarPlan.busiest(fr);
    check(tag + " " + sc + ": busiest card = LancarPlan.busiest", busy.title === "Busiest, " + HH(bz.from) + " to " + HH(bz.to) && busy.body === bz.orders + " orders forecast");
  }
  const M = Z.more(D, G, "base", { seat_a: 1, seat_b: 1 }), e = D.energyDay.summary, rp = D.report, d = rp.decision;
  check(tag + ": energy = the summary's medians", M.energy.closedH === e.lancar.seating_b_closed_hours.median && M.energy.kwhOn === e.all_units_on.kwh.median && M.energy.kwhLancar === e.lancar.kwh.median && M.energy.walkOn === e.all_units_on.walkouts.median && M.energy.walkLancar === e.lancar.walkouts.median);
  check(tag + ": energy rows shown", JSON.stringify(M.energy.rows) === JSON.stringify([["Seating B closed", e.lancar.seating_b_closed_hours.median.toFixed(1) + " h of " + G.hours.length], ["Air-con, all units on", e.all_units_on.kwh.median.toFixed(1) + " kWh"], ["Air-con, with Lancar", e.lancar.kwh.median.toFixed(1) + " kWh"], ["Walk-outs, all units on", String(e.all_units_on.walkouts.median)], ["Walk-outs, with Lancar", String(e.lancar.walkouts.median)]]), JSON.stringify(M.energy.rows));
  const ms = M.model.measures;
  const P100 = (v) => Math.round(v * 100) + "%";
  check(tag + ": model texts shown", ms[0].mText === P100(rp.model.wape) && ms[0].bText === P100(rp.baseline_last_week.wape) && ms[1].mText === String(d.model.rush_hours_flagged) && ms[2].bText === String(d.baseline_last_week.rush_false_alarms) && ms[3].mText === P100(d.model.crew_exact_share) && ms[4].bText === P100(d.baseline_last_week.crew_within_one_share) && M.model.bandText === P100(rp.band_coverage));
  check(tag + ": model bar widths", near(ms[0].mW, rp.model.wape * 100) && near(ms[1].mW, d.model.rush_hours_flagged / Math.max(d.model.rush_hours, d.model.rush_hours_flagged, d.baseline_last_week.rush_hours_flagged) * 100));
  check(tag + ": model check = the report's model and last-week fields", M.model.days === rp.test_days && ms[0].model === rp.model.wape && ms[0].base === rp.baseline_last_week.wape &&
    ms[1].model === d.model.rush_hours_flagged && ms[1].base === d.baseline_last_week.rush_hours_flagged && ms[2].model === d.model.rush_false_alarms && ms[2].base === d.baseline_last_week.rush_false_alarms &&
    ms[3].model === d.model.crew_exact_share && ms[3].base === d.baseline_last_week.crew_exact_share && ms[4].model === d.model.crew_within_one_share && ms[4].base === d.baseline_last_week.crew_within_one_share && M.model.coverage === rp.band_coverage);
}
moreChecks(D, "files");
const D3 = JSON.parse(JSON.stringify(D));
D3.forecast.rows.forEach((r) => { r.orders += (r.hour % 4) + 1; });
D3.roster.rows.forEach((r) => { if (r.hour === 13) r.part_timers += 2; r.crew_needed += 1; });
D3.energyDay.summary.lancar.kwh.median += 1.5; D3.energyDay.summary.lancar.seating_b_closed_hours.median += 0.4;
D3.report.decision.model.crew_exact_share = 0.5; D3.report.model.wape = 0.3; D3.report.band_coverage = 0.73;
D3.energyDay.summary.all_units_on.walkouts.median += 2; D3.energyDay.summary.lancar.walkouts.median += 3;
moreChecks(D3, "changed copy");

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

// 7. Zoom out again: one job, start to finish. The six captions in each state, from the event log's own rows.
const c2 = { console };
c2.window = c2;
vm.createContext(c2);
let threw2 = null;
try { vm.runInContext(read("web/next/js/zoom2.js"), c2, { filename: "web/next/js/zoom2.js" }); } catch (e) { threw2 = e.message; }
check("zoom2 loads without a document", threw2 === null, threw2 || "ok");
const Z2 = c2.LancarZoom2;
const rulesSrc = read("web/js/rules.js");
const holdS = +/var HOLD_S = (\d+);/.exec(rulesSrc)[1];
check("the 30 s hold is the rules' HOLD_S", Z2.HOLD_S === holdS, Z2.HOLD_S + " / " + holdS);
const zones = { queue: { id: "queue", people: 3 }, pickup: { id: "pickup", people: 1, drinks_waiting: 2 },
  seat_a: { id: "seat_a", people: 9, seats: 12, dirty_tables: 3, tables_free: 1 }, seat_b: { id: "seat_b", people: 4, seats: 10, dirty_tables: 0, tables_free: 0 } };
const cap = (row, extra) => Z2.captions(Object.assign({ row, feed: "fresh", unknown: {}, zones, room: 8 }, extra || {})).map((c) => c.value);
const heads = (row, extra) => Z2.captions(Object.assign({ row, feed: "fresh", unknown: {}, zones, room: 8 }, extra || {})).map((c) => c.head);
const none = cap(null);
check("no job: six captions", none.length === 6);
check("no job: five cameras, every zone under its limit, no job needed, nothing after",
  heads(null)[0] === "Five cameras film the shop." && none[3] === "Every zone is under its limit." && none[4] === "No job needed." && none[5] === "", JSON.stringify(none));
check("no job: all four counts", none[2] === "4 counts every 2 s · Queue 3 · Pick-up 1 · Seat A 9/12 · Seat B 4/10", none[2]);
const alert = { id: "a-0001", t: "2026-12-09T08:05:10+08:00", to: "Aina", type: "clear_tables", zone: "seat_a", why: "3 dirty tables, 1 clean table left", basis: "threshold" };
const waiting = { kind: "alert", alert, status: "waiting", response_s: null, outcome: null };
const w = cap(waiting);
check("job waiting: the camera of the job's zone", heads(waiting)[0] === "A camera films Seating A.", heads(waiting)[0]);
check("job waiting: the zone's counts", w[2] === "4 counts every 2 s · Seating A: 3 dirty tables, 1 clean table left in the shop", w[2]);
check("job waiting: the rule's own reason, for HOLD_S", w[3] === alert.why + ", for " + holdS + " s", w[3]);
check("job waiting: who, what, where, when", w[4] === "08:05 · To Aina · clear tables · Seating A", w[4]);
check("job waiting: sent to the person, waiting", w[5] === "Waiting for Aina" && heads(waiting)[5] === "Sent to Aina.", heads(waiting)[5]);
check("steps 4 and 5 keep their own first lines", heads(waiting)[3] === "Lancar checks each count against its limit." && heads(waiting)[4] === "Lancar picks who is free and sends one job." && heads(null)[3] === heads(waiting)[3] && heads(null)[4] === heads(waiting)[4]);
const onIt = Object.assign({}, waiting, { status: "on_it", response_s: 8, dispatched_to: "Ben" });
check("on it: the person who went does the job", heads(onIt)[5] === "Ben clears the tables. The same cameras see it.", heads(onIt)[5]);
check("on it, nobody dispatched: the person asked", heads(Object.assign({}, onIt, { dispatched_to: null }))[5] === "Aina clears the tables. The same cameras see it.");
check("result in: the job was done", heads(Object.assign({}, onIt, { outcome: "3 dirty → 0 in 2 min" }))[5] === "Ben clears the tables. The same cameras see it.");
const missed = Object.assign({}, waiting, { status: "missed" });
check("missed: no answer from the person, level 1's words", heads(missed)[5] === "No answer from Aina." && cap(missed)[5] === "No answer, passed on", heads(missed)[5]);
const gone = Object.assign({}, waiting, { status: "resolved" });
check("withdrawn: not needed after all", heads(gone)[5] === "Not needed after all." && cap(gone)[5] === "No longer needed");
check("a job not on the hold has no 30 s", !/for 30 s/.test(cap({ kind: "alert", alert: Object.assign({}, alert, { basis: "trend" }), status: "waiting" })[3]));
check("answered: on it in n s", cap(Object.assign({}, waiting, { status: "on_it", response_s: 8.4 }))[5] === "On it in 8 s");
check("result: the log's own result line", cap(Object.assign({}, waiting, { status: "on_it", response_s: 8, outcome: "3 dirty → 0 in 2 min" }))[5] === "3 dirty → 0 in 2 min");
check("withdrawn: level 1's words", cap(Object.assign({}, waiting, { status: "resolved" }))[5] === "No longer needed");
const qa = { kind: "alert", alert: Object.assign({}, alert, { to: "Ben", type: "take_orders", zone: "queue", why: "Queue is 10, 2 past the door" }), status: "waiting" };
check("queue job: the queue's camera and its count against the limit", heads(qa)[0] === "A camera films the queue." && cap(qa)[2] === "4 counts every 2 s · Queue 3 of 8" && cap(qa)[4] === "08:05 · To Ben · take orders · Queue");
const note = { kind: "notice", t: "2026-12-09T08:10:00+08:00", what: "At capacity · Queue", why: "Queue is 11, 3 past the door. Nobody is spare to take orders along the queue." };
const n = cap(note);
check("note: the queue's limit, then the note's own text, no job", n[3] === "Queue is 11, 3 past the door." && n[4] === "08:10 · Nobody is spare to take orders along the queue." && n[5] === "", JSON.stringify(n));
check("note: step 5 says no job is sent, step 3 counts the queue", heads(note)[4] === "Nobody is free, so no job is sent." && heads(note)[2] === "AI at the edge counts the queue and drops the frames." && heads(note)[0] === "A camera films the queue.");
const barNote = Object.assign({}, note, { why: "Queue is 11, 3 past the door. The bar has 6 drinks waiting, so taking orders along the queue would only move the crowd to pickup." });
check("bar-full note: step 5 names the bar, not a missing person", heads(barNote)[4] === "The bar is full, so no job is sent.");
const lost = cap(waiting, { feed: "lost" });
check("feed lost: level 1's words, counts unknown, alerts held", lost[1] === "Feed lost · alerts held" && lost[2] === "4 counts every 2 s · ?" && lost[3] === "held" && lost[4] === "Alerts held", JSON.stringify(lost));
check("blocked camera: level 1's words for the job's zone", cap(waiting, { unknown: { seat_a: true } })[2] === "4 counts every 2 s · Seating A camera blocked");
check("blocked camera: ? in the all-zones line", /Seat B \?/.test(cap(null, { unknown: { seat_b: true } })[2]));
check("latest decision skips feed and camera rows", Z2.latest([waiting, { kind: "feed", what: "Feed lost" }]) === waiting && Z2.latest([]) === null);
const full = (row, extra) => Z2.captions(Object.assign({ row, feed: "fresh", unknown: {}, zones, room: 8 }, extra || {}));
const snapZones = JSON.parse(JSON.stringify(zones)); snapZones.seat_b.tables_free = 0; snapZones.seat_a.tables_free = 1; snapZones.seat_a.dirty_tables = 3;
const later = JSON.parse(JSON.stringify(zones)); later.seat_a.dirty_tables = 0; later.seat_a.tables_free = 4;
check("job shown: step 3 shows the counts the job was decided on, not later ones",
  full(waiting, { zones: later, snap: { zones: snapZones, unknown: {} } })[2].value === "4 counts every 2 s · Seating A: 3 dirty tables, 1 clean table left in the shop");
check("idle: step 3 shows the live counts", full(null, { zones: later, snap: { zones: snapZones, unknown: {} } })[2].value.includes("Seat A 9/12"));
check("step 3 first line fits the job", full(waiting)[2].head === "AI at the edge counts the tables and drops the frames." && full(qa)[2].head === "AI at the edge counts the queue and drops the frames." && full(null)[2].head === "AI at the edge counts each zone and drops the frames.");
check("idle: steps 4 to 6 muted, a job is not", full(null)[3].idle && full(null)[4].idle && full(null)[5].idle && !full(waiting)[3].idle && !full(waiting)[4].idle && !full(waiting)[5].idle);
const lostJob = full(waiting, { feed: "lost" });
check("feed lost: nothing reads as a job", lostJob[0].head === "Five cameras film the shop." && lostJob[5].value === "" && !/Aina/.test(JSON.stringify(lostJob)), JSON.stringify(lostJob.map((c) => c.value)));
const fr = Z.rowsFor(D.forecast, "base"), f8 = fr.find((r) => r.hour === 8);
check("side lane: this hour's forecast", Z2.forecastNow(fr, 8) === f8.orders + " orders at 08:00", Z2.forecastNow(fr, 8));
const f13 = fr.find((r) => r.hour === 13);
check("side lane: another hour's forecast, from its own row", f13.orders !== f8.orders && Z2.forecastNow(fr, 13) === f13.orders + " orders at 13:00", Z2.forecastNow(fr, 13));
check("energy lane: the panel's latest action, simulated", Z2.energyLine([{ t: "2026-12-09T09:12:00+08:00", a: { reason: "r" } }]) === "09:12 · r · simulated" && Z2.energyLine([]) === "No change yet");
check("security lane: the three lines, as written", JSON.stringify(Z2.SECURITY) === JSON.stringify(["In a real shop: security", "each camera signs in with its own SIM", "video and counts encrypted on the way", "every job logged with its reason"]));
const zsrc = read("web/next/js/zoom2.js");
for (const p of [/15 s\b/, /mmWave/i, /CO₂|CO2/, /\bkW\b/, /18 weeks/, /reassign/i, /fallback/i, /queueing/i, /converts?/i]) check("zoom2 has no " + p, !p.test(zsrc));
check("the five stations are gone", !/Sense|Compare|Decide/.test(zsrc) && !/how\(\)/.test(zsrc));

console.log(failed ? failed + " CHECK(S) FAILED" : "ALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
