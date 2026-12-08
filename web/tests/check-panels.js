// Headless checks for the four panel scripts. Run from the repo root: node web/tests/check-panels.js
// The scripts are loaded into a bare context: no window, no document. Only the pure functions run.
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

// 1. Each script loads with no window and no document, and exposes one global.
const ctx = { console };
vm.createContext(ctx);
for (const f of ["plan.js", "door.js", "heat.js", "journey.js"]) {
  let threw = null;
  try {
    vm.runInContext(fs.readFileSync(path.join(root, "web", "js", f), "utf8"), ctx, { filename: f });
  } catch (e) {
    threw = e.message;
  }
  check("loads without window or document: " + f, threw === null, threw || "ok");
}
check("no window created by the scripts", typeof ctx.window === "undefined");
check("no document used", typeof ctx.document === "undefined");
const { LancarPlan, LancarDoor, LancarHeat, LancarJourney } = ctx;
check("four globals", !!(LancarPlan && LancarDoor && LancarHeat && LancarJourney));
check("no extra globals", Object.keys(ctx).sort().join(",") === "LancarDoor,LancarHeat,LancarJourney,LancarPlan,console", Object.keys(ctx).sort().join(","));

// ---------- plan: busiest, rosterSummary, diff ----------
const HOURS = [];
for (let h = 6; h <= 20; h++) HOURS.push(h);
const day = (date, scenario, fn) => HOURS.map((h) => {
  const o = fn(h);
  return Object.assign({ date, hour: h, scenario }, o);
});
const BASE_0909 = [12, 23, 45, 44, 44, 24, 18, 18, 19, 17, 18, 16, 15, 14, 10]; // hours 6 to 20
const forecast = {
  source: "stand-in",
  rows: [].concat(
    day("2026-12-09", "base", (h) => ({ orders: BASE_0909[h - 6], low: 0, high: 50 })),
    day("2026-12-09", "mall_event", (h) => ({ orders: h >= 11 && h <= 15 ? 80 : BASE_0909[h - 6], low: 0, high: 90 })),
    day("2026-12-10", "base", (h) => ({ orders: h, low: 0, high: 20 }))
  )
};
const rows0909 = LancarPlan.rowsFor(forecast, "2026-12-09", "base");
check("rowsFor: 15 rows for the day and scenario", rows0909.length === 15, rows0909.length);
check("rowsFor: sorted by hour", rows0909.every((r, i) => i === 0 || r.hour > rows0909[i - 1].hour));
check("rowsFor: other day is separate", LancarPlan.rowsFor(forecast, "2026-12-10", "base").length === 15);
check("rowsFor: missing scenario is empty", LancarPlan.rowsFor(forecast, "2026-12-09", "nope").length === 0);

const busy = LancarPlan.busiest(rows0909);
check("busiest: 08:00-10:00 with 89 orders", busy.from === 8 && busy.to === 10 && busy.orders === 89, JSON.stringify(busy));
const single = LancarPlan.busiest([{ hour: 12, orders: 7 }]);
check("busiest: one row gives a one-hour window", single.from === 12 && single.to === 13 && single.orders === 7, JSON.stringify(single));
check("busiest: unsorted input still works", LancarPlan.busiest([{ hour: 9, orders: 44 }, { hour: 8, orders: 45 }]).orders === 89);
check("busiest: empty gives null", LancarPlan.busiest([]) === null);

const rosterRows = [
  { scenario: "base", hour: 7, crew_needed: 5, crew_planned: 4, part_timers: 1, over_rostered: 0 },
  { scenario: "base", hour: 8, crew_needed: 6, crew_planned: 4, part_timers: 2, over_rostered: 0 },
  { scenario: "base", hour: 12, crew_needed: 3, crew_planned: 4, part_timers: 0, over_rostered: 1 },
  { scenario: "base", hour: 13, crew_needed: 3, crew_planned: 4, part_timers: 0, over_rostered: 1 }
];
const sum = LancarPlan.rosterSummary(rosterRows);
check("rosterSummary: 3 part-timer hours, 2 over-rostered", sum.part_timer_hours === 3 && sum.over_rostered_hours === 2, JSON.stringify(sum));
const derived = LancarPlan.rosterSummary([{ hour: 9, crew_needed: 6, crew_planned: 4 }, { hour: 14, crew_needed: 2, crew_planned: 4 }]);
check("rosterSummary: works from crew counts alone", derived.part_timer_hours === 2 && derived.over_rostered_hours === 2, JSON.stringify(derived));
const ch = [LancarPlan.changeFor(rosterRows[0]), LancarPlan.changeFor(rosterRows[2]), LancarPlan.changeFor({ crew_needed: 4, crew_planned: 4 })];
check("change column: +1 part-timer / 1 more than needed / no change",
  ch[0].text === "+1 part-timer" && ch[1].text === "1 more than needed" && ch[2].text === "no change", ch.map((c) => c.text).join(" | "));
check("change column: plural", LancarPlan.changeFor(rosterRows[1]).text === "+2 part-timers");

const base09 = LancarPlan.rowsFor(forecast, "2026-12-09", "base");
const event09 = LancarPlan.rowsFor(forecast, "2026-12-09", "mall_event");
const d = LancarPlan.diff(base09, event09);
// hours 11..15: 80 against 24, 18, 18, 19, 17 -> 56 + 62 + 62 + 61 + 63
check("diff: +304 orders between 11:00 and 16:00", d.extra_orders === 304 && d.from === 11 && d.to === 16, JSON.stringify(d));
check("diff: same rows give no change", LancarPlan.diff(base09, base09).from === null && LancarPlan.diff(base09, base09).extra_orders === 0);
const q = LancarPlan.qualityLine({ test_days: 28, model: { wape: 0.18 }, baseline_last_week: { wape: 0.24 }, band_coverage: 0.81 });
check("quality line: the error alone when the report has no decision test",
  q === "We checked it on the last 28 days it never saw: hour by hour it is off by 18% of orders, against 24% for copying the same hour last week.", q);
const q2 = LancarPlan.qualityLine({
  test_days: 28, model: { wape: 0.39 }, baseline_last_week: { wape: 0.45 },
  decision: {
    model: { rush_hours: 72, rush_hours_flagged: 55, rush_false_alarms: 29, crew_exact_share: 0.62, crew_within_one_share: 0.86 },
    baseline_last_week: { rush_hours: 72, rush_hours_flagged: 40, rush_false_alarms: 25, crew_exact_share: 0.56, crew_within_one_share: 0.83 }
  }
});
check("quality line: rush hours flagged and crew number right, from the decision test",
  q2.indexOf("flagged 55 of the 72 rush hours (copying the same hour last week flags 40) and raised 29 false alarms") > 0 &&
  q2.indexOf("right for 62% of hours and within one person for 86%") > 0 && q2.indexOf("off by 39% of orders, against 45%") > 0, q2);
check("roster date is the first forecast day", LancarPlan.rosterDate(forecast) === "2026-12-09");
const svg = LancarPlan.chartSVG(base09);
check("chart: 15 bars, rush bars in accent", (svg.match(/pl-bar-rush/g) || []).length === 3 && (svg.match(/class="pl-bar /g) || []).length === 15, (svg.match(/class="pl-bar /g) || []).length);

// ---------- door: advise ----------
const msg = (queuePeople, drinks, freeA, freeB, waitingSeat) => ({
  t: "2026-12-09T12:31:05+08:00", source: "simulated",
  zones: [
    { id: "queue", people: queuePeople, in_total: 96, dwell_s: 240 },
    { id: "pickup", people: 5, in_total: 88, drinks_waiting: drinks, waiting_seat: waitingSeat || 0 },
    { id: "seat_a", people: 3, in_total: 25, seats: 12, tables_free: freeA, dirty_tables: 6 - freeA },
    { id: "seat_b", people: 0, in_total: 14, seats: 10, tables_free: freeB, dirty_tables: 0 }
  ],
  sensors: []
});
const ok = LancarDoor.advise(msg(4, 3, 1, 4, 1));
check("advise ok: exact headline", ok.tone === "ok" && ok.headline === "Tables free", ok.headline);
check("advise ok: names the zone with more free tables", ok.lines[0] === "Seating B has 4 clean tables", ok.lines[0]);
check("advise ok: wait line", ok.lines[1] === "Order in about 4 minutes, drink about 3 minutes after", ok.lines[1]);
check("advise ok: drink wait is at least 1 minute", LancarDoor.advise(msg(1, 0, 6, 5, 0)).drink_wait === 1);
const busyDoor = LancarDoor.advise(msg(2, 2, 0, 2, 0));
check("advise busy: exact headline", busyDoor.tone === "busy" && busyDoor.headline === "2 tables left", busyDoor.headline);
check("advise busy: names the zone", busyDoor.lines[0] === "Seating B has 2 clean tables", busyDoor.lines[0]);
check("advise busy: one table", LancarDoor.advise(msg(0, 1, 1, 0, 0)).headline === "1 table left");
const full = LancarDoor.advise(msg(3, 3, 0, 0, 3));
check("advise full: exact headline", full.tone === "full" && full.headline === "No table right now", full.headline);
check("advise full: takeaway wait is order wait + drink wait", full.lines[0] === "Takeaway is ready in about 6 minutes", full.lines[0]);
check("advise full: people waiting for a table", full.lines[1] === "3 people are waiting for a table", full.lines[1]);
check("advise full: wait line is still there", full.lines[2] === "Order in about 3 minutes, drink about 3 minutes after", full.lines[2]);
check("advise full: no waiting line when nobody waits", LancarDoor.advise(msg(3, 3, 0, 0, 0)).lines.length === 2);
check("advise: order wait rounds up", LancarDoor.advise(msg(7, 4, 0, 5, 0)).order_wait === 7);
check("advise: empty message gives null", LancarDoor.advise(null) === null && LancarDoor.advise({ zones: [] }) === null);
check("updated text from the feed time", LancarDoor.updatedText(msg(1, 1, 3, 3)) === "12:31");

// ---------- heat: buckets over 12 minutes ----------
const heat = LancarHeat.create();
const heatMsg = (t, queuePeople, freeB, dirtyB) => ({
  t, source: "simulated",
  zones: [
    { id: "queue", people: queuePeople, in_total: 96, dwell_s: 240 },
    { id: "pickup", people: 5, in_total: 88, drinks_waiting: 4, waiting_seat: 1 },
    { id: "seat_a", people: 3, in_total: 25, seats: 12, tables_free: 0, dirty_tables: 3 },
    { id: "seat_b", people: 0, in_total: 14, seats: 10, tables_free: freeB, dirty_tables: dirtyB }
  ],
  sensors: []
});
// bucket 12:00-12:05: queue 4,4,4 ; bucket 12:05-12:10: queue 9,10,9 (over its 8 places)
["12:00:00", "12:02:00", "12:04:00"].forEach((s) => heat.add(heatMsg("2026-12-09T" + s + "+08:00", 4, 5, 0)));
["12:05:00", "12:07:00", "12:09:00"].forEach((s) => heat.add(heatMsg("2026-12-09T" + s + "+08:00", 9, 3, 2)));
const buckets = heat.buckets();
check("heat: 24 columns", buckets.length === 24, buckets.length);
check("heat: first 22 columns are empty", buckets.slice(0, 22).every((b) => b.samples === 0));
const b22 = buckets[22], b23 = buckets[23];
check("heat: 3 samples in each full bucket", b22.samples === 3 && b23.samples === 3, b22.samples + "," + b23.samples);
check("heat: bucket 1 queue use is 4/8", near(b22.zones.queue.use, 0.5), b22.zones.queue.use);
check("heat: bucket 2 queue use clamps to 1", b23.zones.queue.use === 1, b23.zones.queue.use);
check("heat: bucket 2 queue keeps the raw value 9/8 = 1.125", near(b23.zones.queue.over, 1.125), b23.zones.queue.over);
check("heat: bucket 2 queue averages 9 people before clamping", near(b23.zones.queue.over * 8, 9));
check("heat: pickup use is 5/10", near(b22.zones.pickup.use, 0.5), b22.zones.pickup.use);
check("heat: seating A in use by customers is (6-0-3)/6", near(b22.zones.seat_a.use, 0.5) && near(b22.zones.seat_a.dirty, 0.5), JSON.stringify(b22.zones.seat_a));
check("heat: seating B bucket 1 is empty and clean", b22.zones.seat_b.use === 0 && b22.zones.seat_b.dirty === 0);
check("heat: seating B bucket 2 is (5-3-2)/5 used, 2/5 dirty", near(b23.zones.seat_b.use, 0) && near(b23.zones.seat_b.dirty, 0.4), JSON.stringify(b23.zones.seat_b));
check("heat: bucket starts are 5 minutes apart", b23.start - b22.start === 5 * 60 * 1000);
check("heat: oldest on the left", b22.start < b23.start);
check("heat: time label is shop-local", LancarHeat.timeLabel(b22.start, 480) === "12:00" && LancarHeat.timeLabel(b23.start, 480) === "12:05", LancarHeat.timeLabel(b22.start, 480));
const steps = [0, 0.1, 0.2, 0.25, 0.5, 0.75, 0.99, 1].map(LancarHeat.step);
check("heat: five colour steps", JSON.stringify(steps) === JSON.stringify([0, 0, 1, 1, 2, 3, 4, 4]), steps.join(","));
const grid = LancarHeat.gridSVG(buckets, 480);
check("heat: 96 cells in the grid", (grid.match(/class="pl-heat-cell/g) || []).length === 96);
check("heat: dirty corner mark on the three cells at or over 40%", (grid.match(/pl-heat-dirty/g) || []).length === 3, (grid.match(/pl-heat-dirty/g) || []).length);
check("heat: red outline on the queue cell over capacity", (grid.match(/pl-heat-over/g) || []).length === 1, (grid.match(/pl-heat-over/g) || []).length);
check("heat: no window or document needed", typeof ctx.window === "undefined" && typeof ctx.document === "undefined");

// sayings over a quiet hour: A empty, B 60% used (below 70%)
const quiet = LancarHeat.create();
for (let m = 0; m < 60; m += 5) {
  const t = "2026-12-09T13:" + String(m).padStart(2, "0") + ":00+08:00";
  quiet.add({ t, zones: [{ id: "seat_a", tables_free: 6, dirty_tables: 0 }, { id: "seat_b", tables_free: 2, dirty_tables: 0 }] });
}
const said = LancarHeat.sayings(quiet.buckets());
check("heat: Seating A was 0% used and could be closed", said[0] === "Seating A was 0% used in the last hour. It could be closed and its air-conditioning set to eco.", said[0]);
check("heat: Seating B was 60% used, no advice", said[1] === "Seating B was 60% used in the last hour.", said[1]);
// both busy: no advice for either
const loud = LancarHeat.create();
for (let m = 0; m < 60; m += 5) {
  const t = "2026-12-09T13:" + String(m).padStart(2, "0") + ":00+08:00";
  loud.add({ t, zones: [{ id: "seat_a", tables_free: 5, dirty_tables: 0 }, { id: "seat_b", tables_free: 1, dirty_tables: 0 }] });
}
check("heat: no closing advice while the other zone is 80% used", LancarHeat.sayings(loud.buckets())[0].indexOf("closed") < 0, LancarHeat.sayings(loud.buckets())[0]);

// ---------- journey: steady stream ----------
// 2 people always in the queue, 1 entry a minute, a sample every 30 simulated seconds for 20 minutes.
const j = LancarJourney.create();
const start = Date.parse("2026-12-09T12:00:00+08:00");
for (let i = 0; i <= 40; i++) {
  const t = new Date(start + i * 30000);
  const p = (n) => String(n).padStart(2, "0");
  const ts = "2026-12-09T" + p(t.getUTCHours() + 8) + ":" + p(t.getUTCMinutes()) + ":" + p(t.getUTCSeconds()) + "+08:00";
  j.add({
    t: ts, zones: [
      { id: "queue", people: 2, in_total: 100 + Math.floor(i / 2) },
      { id: "pickup", people: 4, in_total: 50 + Math.floor(i / 2) },
      { id: "seat_a", people: 6, in_total: 30 },
      { id: "seat_b", people: 2, in_total: 20 + Math.floor(i / 4) }
    ]
  });
}
const snap = j.snapshot();
check("journey: queue people now", snap.stages.queue.people === 2, snap.stages.queue.people);
check("journey: 15 entries in the last 15 minutes", snap.stages.queue.entries === 15, snap.stages.queue.entries);
check("journey: queue average is 2.0 minutes", near(snap.stages.queue.avg_min, 2.0), snap.stages.queue.avg_min);
check("journey: pickup average is 4.0 minutes (4 people, 1 entry a minute)", near(snap.stages.pickup.avg_min, 4.0), snap.stages.pickup.avg_min);
check("journey: seating merges A and B", snap.stages.seating.people === 8 && snap.stages.seating.split.a === 6 && snap.stages.seating.split.b === 2);
check("journey: seating entries are A + B (8 from B, none from A)", snap.stages.seating.entries === 8, snap.stages.seating.entries);
check("journey: share of drink buyers who sat down is 8/15", near(snap.sat_share, 8 / 15), snap.sat_share);
check("journey: nobody standing when waiting_seat is absent", snap.standing_now === 0);

// nobody enters: the average is a dash, not a division by zero
const still = LancarJourney.create();
for (let i = 0; i <= 10; i++) still.add({ t: "2026-12-09T12:00:" + (i < 10 ? "0" + i : i) + "+08:00", zones: [{ id: "queue", people: 3, in_total: 40 }] });
const stillSnap = still.snapshot();
check("journey: no entries gives a dash for the average", stillSnap.stages.queue.avg_min === null && stillSnap.stages.queue.entries === 0);
check("journey: missing zones count as zero", stillSnap.stages.pickup.people === 0 && stillSnap.stages.seating.people === 0);
check("journey: empty journey gives null", LancarJourney.create().snapshot() === null);
check("journey: drawing works with no data", LancarJourney.drawingSVG(null).indexOf("<svg") === 0);
const drawing = LancarJourney.drawingSVG(snap);
check("journey: three stage boxes and no standing box when nobody waits", (drawing.match(/class="pl-j-box/g) || []).length === 3, (drawing.match(/class="pl-j-box/g) || []).length);

// standing_now above zero shows the fourth box
const standing = LancarJourney.create();
standing.add({ t: "2026-12-09T12:00:00+08:00", zones: [{ id: "queue", people: 0, in_total: 1 }, { id: "pickup", people: 0, in_total: 1, waiting_seat: 2 }] });
const standingSnap = standing.snapshot();
check("journey: standing_now reads waiting_seat", standingSnap.standing_now === 2, standingSnap.standing_now);
check("journey: fourth box appears", (LancarJourney.drawingSVG(standingSnap).match(/pl-j-box/g) || []).length === 4);
check("journey: no average yet says so in the drawing", LancarJourney.drawingSVG(standingSnap).indexOf("no stay time yet") >= 0);

console.log(failed ? failed + " check(s) failed" : "ALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
