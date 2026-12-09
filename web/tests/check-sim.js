// Headless checks for web/js/sim.js. Run from the repo root: node web/tests/check-sim.js
// Loads the classic scripts into a fake `window` (no DOM), then tests the frozen contract.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
const ctx = { console, Math, Date, JSON, setTimeout, clearTimeout };
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["rng.js", "bus.js", "sim.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, "web", "js", f), "utf8"), ctx, { filename: f });
}

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  -> " + detail : ""));
  if (!ok) failed++;
}
const sameKeys = (a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

const { LancarSim, LancarBus, LancarRng } = ctx;
check("globals exist", !!(LancarSim && LancarBus && LancarRng));
check("no document used", typeof ctx.document === "undefined");

// Contract shape
const contract = JSON.parse(fs.readFileSync(path.join(root, "contract", "zone-state.json"), "utf8"));
const sim = LancarSim.create({ seed: 7 });
for (let i = 0; i < 900; i++) sim.step(); // 30 simulated minutes
const zs = sim.zoneState();
check("top-level keys match contract", sameKeys(zs, contract), Object.keys(zs).join(","));
check('source is "simulated"', zs.source === "simulated");
check("timestamp is +08:00 ISO", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(zs.t), zs.t);
for (const cz of contract.zones) {
  const z = (zs.zones || []).find((x) => x.id === cz.id);
  check("zone " + cz.id + " keys match", !!z && sameKeys(z, cz), z ? Object.keys(z).join(",") : "missing");
}
check("one sensor entry per zone", (zs.sensors || []).length === 4, String((zs.sensors || []).length));
for (const s of zs.sensors || []) {
  check("sensor " + s.zone + " keys match", sameKeys(s, contract.sensors[0]), Object.keys(s).join(","));
}

// Determinism: same seed, same sequence
function trace(seed, steps) {
  const s = LancarSim.create({ seed });
  const out = [];
  for (let i = 0; i < steps; i++) { s.step(); out.push(JSON.stringify(s.zoneState())); }
  return out.join("\n");
}
check("same seed gives identical 600-step sequence", trace(7, 600) === trace(7, 600));
check("different seed gives a different sequence", trace(7, 600) !== trace(8, 600));

// Headless run, repeatable, and the rush actually loads the shop
const a = LancarSim.runHeadless({ seed: 7, minutes: 90, scenario: "rush" });
const b = LancarSim.runHeadless({ seed: 7, minutes: 90, scenario: "rush" });
check("runHeadless is repeatable", JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a));
for (const k of ["served", "wait_min_avg", "dirty_table_min", "standing_min", "walkouts", "turned_away", "lost", "kwh", "kwh_baseline"]) {
  check("metric " + k + " is a finite number", Number.isFinite(a[k]), String(a[k]));
}
check("lost is turned away plus walk-outs", a.lost === a.turned_away + a.walkouts, JSON.stringify(a));
const calm = LancarSim.runHeadless({ seed: 7, minutes: 90 });
check("the old scenario name still works", LancarSim.create({ seed: 7 }).scenario("lunch_rush") === true);
check("a rush serves more people than a calm run", a.served > calm.served, a.served + " vs " + calm.served);
check("kwh equals baseline when nothing is switched off", Math.abs(a.kwh - a.kwh_baseline) < 1e-6, a.kwh + " vs " + a.kwh_baseline);

// Scenario and controls
const s2 = LancarSim.create({ seed: 7 });
for (let i = 0; i < 300; i++) s2.step();
const before = s2.zoneState().zones.find((z) => z.id === "seat_a").dirty_tables;
s2.scenario("tables_dirty");
s2.step();
const after = s2.zoneState().zones.find((z) => z.id === "seat_a").dirty_tables;
check("tables_dirty raises dirty tables in seat_a", after > before, before + " -> " + after);
s2.dispatch("Dina", "clear_tables", "seat_a");
for (let i = 0; i < 300; i++) s2.step(); // 10 simulated minutes
const cleared = s2.zoneState().zones.find((z) => z.id === "seat_a").dirty_tables;
check("dispatch clears the dirty tables", cleared < after, after + " -> " + cleared);
s2.setAc("seat_b", "off");
for (let i = 0; i < 60; i++) s2.step();
const sb = s2.zoneState().sensors.find((x) => x.zone === "seat_b");
check("AC off draws 0 kW but keeps kw_baseline", sb.kw === 0 && sb.kw_baseline > 0 && sb.ac === "off", JSON.stringify(sb));
const m = s2.metrics();
check("kwh drops below baseline after AC off", m.kwh < m.kwh_baseline, m.kwh + " vs " + m.kwh_baseline);

// A crew move has a cost, and nobody on a break can be sent
const s3 = LancarSim.create({ seed: 7 });
check("someone on a break cannot be dispatched", s3.dispatch("Ben", "clear_tables", "seat_a") === false);
function drinkWait(pullBarista) {
  const s = LancarSim.create({ seed: 7, rounds: false });
  s.scenario("rush");
  for (let i = 0; i < 1500; i++) {
    if (pullBarista && i % 150 === 0) { s.scenario("tables_dirty"); s.dispatch("Dina", "clear_tables", "seat_a"); }
    s.step();
  }
  return s.metrics().drink_min_avg;
}
check("pulling a barista makes drinks slower", drinkWait(true) > drinkWait(false), drinkWait(false) + " -> " + drinkWait(true));
const wz = LancarSim.create({ seed: 7 }).zoneState().zones;
check("an empty shop has every table free", wz[2].tables_free === 6 && wz[3].tables_free === 5 && wz[1].waiting_seat === 0);
check("an unknown task is refused", LancarSim.create({ seed: 7 }).dispatch("Dina", "mop_floor", "seat_a") === false);

// Queue: customers balk at a queue out in the walkway, and the handheld order point.
// The rush starts at 08:10 (step 1200), as in the before/after runs, when the forecast is busiest.
const BALK_AT = 14, RUSH_AT = 1200, WALK_STEPS = 10;
const ORDERS_MIN_S = 60, ORDERS_DONE_AT = 2, ORDERS_BAR_BEHIND = 6, ORDERS_MAX_S = 1200;
// Every customer who joined the queue (in_total) is still queueing, ordering, or has ordered (pickup in_total).
function accounted(s) {
  const zs = s.zoneState(), st = s.state();
  return zs.zones[0].in_total === st.queue.length + (st.atTill ? 1 : 0) + (st.order2 ? 1 : 0) + zs.zones[1].in_total;
}
// Nobody takes orders here: no floater and no rounds, so the queue only ever meets the till.
const noFloater = LancarSim.defaultCrew().filter((c) => c.role !== "floater");
const sq = LancarSim.create({ seed: 3, rounds: false, crew: noFloater });
let maxQ = 0, balance = true;
for (let i = 0; i < 3600; i++) {
  if (i === RUSH_AT) sq.scenario("rush");
  sq.step(); maxQ = Math.max(maxQ, sq.state().queue.length); balance = balance && accounted(sq);
}
const mb = sq.metrics();
check("the queue never grows past the balking point", maxQ === BALK_AT, "longest queue " + maxQ);
check("customers are turned away once the queue is out in the walkway", mb.turned_away > 0, String(mb.turned_away));
check("every arrival is accounted for at every step", balance);

// The handheld: one person takes orders along the queue while the till keeps going.
function handheld(sendAtStep) {
  const s = LancarSim.create({ seed: 3, rounds: false });
  const log = { sent: null, refused: null, sawOrder2: null, crewTask: null, barWhileAway: 0, arrivedStep: null, returnStep: null, freeStep: null, accounted: true,
    exitRule: true, exitAtReturn: null };
  for (let i = 0; i < 5400; i++) {
    if (i === RUSH_AT) s.scenario("rush");
    if (i === sendAtStep) {
      log.sent = s.dispatch("Ben", "take_orders", "queue");
      log.refused = s.dispatch("Chong", "take_orders", "queue") === false;
    }
    s.step();
    const st = s.state(), ben = st.crew.find((c) => c.name === "Ben");
    log.accounted = log.accounted && accounted(s);
    if (st.order2 && !log.sawOrder2) { log.sawOrder2 = st.order2; log.crewTask = ben.task; }
    if (ben.phase === "orders" && log.arrivedStep === null) log.arrivedStep = i;
    if (ben.phase === "orders") log.barWhileAway = Math.max(log.barWhileAway, st.bar.making.length);
    // The exit rule, read from the outside: once their minimum stay is over the order taker goes back
    // when the queue is short or the bar is behind (or at the cap), but never with a customer half ordered.
    const stayed = log.arrivedStep === null ? 0 : (i - log.arrivedStep) * 2;
    const exitNow = stayed >= ORDERS_MAX_S || (stayed >= ORDERS_MIN_S && (st.queue.length <= ORDERS_DONE_AT || st.bar.pending >= ORDERS_BAR_BEHIND));
    if (ben.phase === "orders" && !st.order2 && i > log.arrivedStep && exitNow) log.exitRule = false; // should have left
    if (ben.phase === "return" && log.returnStep === null) { log.returnStep = i; log.exitAtReturn = exitNow; }
    if (log.returnStep !== null && log.freeStep === null && !ben.busy) log.freeStep = i;
  }
  log.metrics = s.metrics();
  return log;
}
const sendAt = 1560; // 08:22: twelve minutes into the rush, and Ben's shift has started
const hh = handheld(sendAt);
check("take_orders can be dispatched to the floater", hh.sent === true);
check("only one handheld: a second order taker is refused", hh.refused === true);
check("the handheld serves a customer with their own till time", !!hh.sawOrder2 && hh.sawOrder2.total_s >= 45 && hh.sawOrder2.total_s <= 75 && hh.crewTask === "take_orders", JSON.stringify(hh.sawOrder2));
// dispatch() runs before the step, so the 10-step walk ends on step sendAt + 9
check("the order taker arrives after the 20 s walk", hh.arrivedStep === sendAt + WALK_STEPS - 1, String(hh.arrivedStep));
check("taking orders leaves the floater off the bar", hh.barWhileAway <= 2, String(hh.barWhileAway));
const stint = (hh.returnStep - hh.arrivedStep) * 2;
check("the stint lasts at least the minimum stay and at most the cap plus one order", stint >= ORDERS_MIN_S && stint <= ORDERS_MAX_S + 75 + 2, stint + " s");
check("the order taker leaves exactly when the queue is short or the bar is behind", hh.exitRule === true && hh.exitAtReturn === true, "at " + stint + " s");
check("the order taker walks back and is free again", hh.freeStep === hh.returnStep + WALK_STEPS, hh.returnStep + " -> " + hh.freeStep);
check("every arrival is accounted for with the handheld open", hh.accounted);
const none = handheld(-1);
check("the handheld turns fewer people away", hh.metrics.turned_away < none.metrics.turned_away, none.metrics.turned_away + " -> " + hh.metrics.turned_away);
check("...and serves more of them", hh.metrics.served > none.metrics.served, none.metrics.served + " -> " + hh.metrics.served);
check("same seed and same calls give the same run, handheld included", JSON.stringify(handheld(sendAt)) === JSON.stringify(hh));
function arrivalsBy(sendAtStep) {
  const s = LancarSim.create({ seed: 3, rounds: false });
  for (let i = 0; i < 5400; i++) {
    if (i === RUSH_AT) s.scenario("rush");
    if (i === sendAtStep) s.dispatch("Ben", "take_orders", "queue");
    s.step();
  }
  return s.zoneState().zones[0].in_total + s.metrics().turned_away;
}
check("the handheld changes who joins, never who arrives", arrivalsBy(sendAt) === arrivalsBy(-1), arrivalsBy(sendAt) + " vs " + arrivalsBy(-1));

// The routine round clears tables only, as before. A crew that opens the second order point by
// itself (roundOrders) takes orders on the round when the queue is past the door.
function roundTakesOrders(rounds, roundOrders) {
  const s = LancarSim.create({ seed: 3, rounds, roundOrders });
  let seen = false;
  for (let i = 0; i < 3600 && !seen; i++) {
    if (i === RUSH_AT) s.scenario("rush");
    s.step(); seen = s.state().crew.some((c) => c.task === "take_orders");
  }
  return seen;
}
check("by default the round never takes orders", roundTakesOrders(true, undefined) === false);
check("with roundOrders the round takes orders when the queue is past the door", roundTakesOrders(true, true) === true);
check("with no rounds nobody takes orders unasked", roundTakesOrders(false, true) === false);

// The bar is never left empty: the second barista cannot be sent while the first is away.
const sbar = LancarSim.create({ seed: 7 });
for (let i = 0; i < 300; i++) sbar.step();
sbar.scenario("tables_dirty");
check("one barista can be sent", sbar.dispatch("Chong", "clear_tables", "seat_a") === true);
check("the last barista at the bar cannot be sent", sbar.dispatch("Dina", "clear_tables", "seat_a") === false && sbar.dispatch("Dina", "take_orders", "queue") === false);
const st0 = LancarSim.create({ seed: 7 }).state();
check("state has order2 and a task per crew member", st0.order2 === null && st0.crew.every((c) => c.task === null));

// ---------- app orders ----------
// The same seed with and without app orders: the same people arrive, some of them ordered ahead.
function day(share, extra) {
  const sim = LancarSim.create(Object.assign({ seed: 11, onlineShare: share }, extra || {}));
  let seenAppInQueue = false, sawReadyApp = false;
  for (let i = 0; i < 30 * 150; i++) { // 150 simulated minutes, through the morning peak
    sim.step();
    const st = sim.state();
    if (st.queue.some((c) => c.app)) seenAppInQueue = true;
    if (sim.zoneState().zones[1].ready_app > 0) sawReadyApp = true;
  }
  const z = sim.zoneState().zones;
  return { m: sim.metrics(), in_queue: z[0].in_total, in_pickup: z[1].in_total, seenAppInQueue, sawReadyApp, zoneKeys: Object.keys(z[1]).join(","), sim };
}
const walkIn = day(0), mixed = day(LancarSim.APP_SHARE);
check("APP_SHARE is exported", LancarSim.APP_SHARE === 0.33, String(LancarSim.APP_SHARE));
check("with no app share the metrics and the zone message keep their old shape", !("app_served" in walkIn.m) && walkIn.zoneKeys.indexOf("ready_app") < 0, walkIn.zoneKeys);
check("with a share, app customers are served", mixed.m.app_served > 20 && mixed.m.app_served < mixed.m.served, mixed.m.app_served + " of " + mixed.m.served);
check("an app customer never stands in the queue", mixed.seenAppInQueue === false);
check("app orders are a share of the orders, not extra: fewer people join the queue", mixed.in_queue < walkIn.in_queue, mixed.in_queue + " against " + walkIn.in_queue);
const share = mixed.m.app_orders / (mixed.m.app_orders + mixed.in_queue);
check("about a third of the orders came in on the app", share > 0.25 && share < 0.41, share.toFixed(2));
check("a finished app drink waits on the shelf and is reported as ready_app", mixed.sawReadyApp === true);
check("the app customer's wait is measured from walking in", mixed.m.app_wait_min_avg >= 0 && mixed.m.app_wait_min_avg < mixed.m.drink_min_avg, mixed.m.app_wait_min_avg + " against " + mixed.m.drink_min_avg);
check("the same seed and share give the same morning", JSON.stringify(day(LancarSim.APP_SHARE).m) === JSON.stringify(mixed.m));

// The till person can be sent to the tables; the counter takes no orders until they are back.
const stp = LancarSim.create({ seed: 7 });
stp.scenario("rush");
for (let i = 0; i < 30 * 100; i++) stp.step(); // well into the morning, customers arriving
stp.scenario("tables_dirty");
check("the till person can be sent to clear tables", stp.dispatch("Aina", "clear_tables", "seat_a") === true);
let ordersWhileAway = 0, awaySteps = 0, ordersBefore = stp.zoneState().zones[1].in_total, queuedAway = 0, queueShrank = false, lastQueue = 0;
for (let i = 0; i < 400; i++) {
  stp.step();
  const aina = stp.state().crew.find((c) => c.name === "Aina");
  if (!aina.where) break;
  awaySteps++;
  const q = stp.state().queue.length;
  if (awaySteps > 30) { if (q < lastQueue) queueShrank = true; queuedAway = Math.max(queuedAway, q); }
  lastQueue = q;
  if (awaySteps > 30) ordersWhileAway = stp.zoneState().zones[1].in_total - ordersBefore; // the customer already at the till finishes first
  else ordersBefore = stp.zoneState().zones[1].in_total;
}
check("nobody orders at the counter while the till person is away", awaySteps > 30 && ordersWhileAway === 0, awaySteps + " steps away, " + ordersWhileAway + " orders");
check("the queue waits where it is until the till person is back", queuedAway > 0 && !queueShrank, "up to " + queuedAway + " queueing, queue " + (queueShrank ? "moved" : "did not move"));
check("the till person comes back", stp.state().crew.find((c) => c.name === "Aina").where === null);

console.log(failed === 0 ? "\nALL CHECKS PASSED" : "\n" + failed + " CHECK(S) FAILED");
process.exit(failed === 0 ? 0 : 1);
