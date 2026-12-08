// Headless checks for web/js/proof.js (the Results pane). Run from the repo root: node web/tests/check-proof.js
// Reads the real results files, so a rerun of run-before-after.js or run-energy-day.js is checked as well.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail !== undefined ? "  -> " + detail : ""));
  if (!ok) failed++;
}
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const count = (s, re) => (s.match(re) || []).length;

// ---------- loads with no window and no document, one global ----------
const ctx = { console };
vm.createContext(ctx);
let threw = null;
try { vm.runInContext(read("web/js/proof.js"), ctx, { filename: "proof.js" }); } catch (e) { threw = e.message; }
check("loads without window or document", threw === null, threw || "ok");
check("one global, LancarProof", Object.keys(ctx).sort().join(",") === "LancarProof,console", Object.keys(ctx).sort().join(","));
const P = ctx.LancarProof;
check("public functions", ["summarize", "headline", "plotSVG", "paneHTML", "replayPlan", "replaySeed", "compareReplay", "mount"].every((k) => typeof P[k] === "function"));

// ---------- summarize against the real files ----------
const ba = JSON.parse(read("results/before-after.json"));
const ed = JSON.parse(read("results/energy-day.json"));
const s = P.summarize(ba, ed);
const sc = ba.scenarios[ba.headline];
const WO = "without_lancar", W = "alerts_only";
check("headline scenario is the one the file names", s.scenario === ba.headline, s.scenario);

for (const arm of [WO, W]) {
  for (const k of ["walkouts", "dirty_table_min", "drink_min_avg", "wait_min_avg"]) {
    check("stored median " + arm + " " + k, s.medians[arm][k] === sc.summary[arm][k].median, s.medians[arm][k] + " vs " + sc.summary[arm][k].median);
  }
}

// Medians recomputed from the per-seed runs, with the summary block removed, match the stored summary.
const noSummary = JSON.parse(JSON.stringify(ba));
delete noSummary.scenarios[ba.headline].summary;
const s2 = P.summarize(noSummary, ed);
for (const arm of [WO, W]) {
  for (const k of ["walkouts", "dirty_table_min", "drink_min_avg", "wait_min_avg"]) {
    check("median from runs " + arm + " " + k, s2.medians[arm][k] === sc.summary[arm][k].median, s2.medians[arm][k] + " vs " + sc.summary[arm][k].median);
  }
}

// Better/worse counted here, independently, from the per-seed runs.
const wo = sc.runs[WO], wi = sc.runs[W];
const bySeed = {};
wi.forEach((m) => { bySeed[m.seed] = m; });
let better = 0, worse = 0, same = 0, dirtyBetter = 0;
const worseSeeds = [];
wo.forEach((m) => {
  const o = bySeed[m.seed];
  if (o.walkouts < m.walkouts) better++;
  else if (o.walkouts > m.walkouts) { worse++; worseSeeds.push(m.seed); }
  else same++;
  if (o.dirty_table_min < m.dirty_table_min) dirtyBetter++;
});
check("walk-outs better count", s.walkouts.better === better, s.walkouts.better + " vs " + better);
check("walk-outs worse count", s.walkouts.worse === worse, s.walkouts.worse + " vs " + worse);
check("walk-outs no-change count", s.walkouts.same === same, s.walkouts.same + " vs " + same);
check("walk-outs total is the number of seeds", s.walkouts.total === wo.length && s.runs_per_arm === wo.length, s.walkouts.total);
check("better count equals seeds_better_than_without", s.walkouts.better === sc.seeds_better_than_without[W].walkouts && s.walkouts.matches_stored === true,
  s.walkouts.better + " vs " + sc.seeds_better_than_without[W].walkouts);
check("worse seeds listed", JSON.stringify(s.walkouts.worse_seeds.map((p) => p.seed)) === JSON.stringify(worseSeeds), JSON.stringify(worseSeeds));
check("dirty tables better count equals the file", s.dirty_tables.better === dirtyBetter && dirtyBetter === sc.seeds_better_than_without[W].dirty_table_min, dirtyBetter);

check("one pair per seed", s.pairs.length === wo.length);
check("pairs hold the per-seed walk-outs", s.pairs.every((p) => p.without === wo.find((m) => m.seed === p.seed).walkouts && p.with === bySeed[p.seed].walkouts));
check("ack delay read from the file", s.ack_delay_s === ba.ack_delay_s, s.ack_delay_s);
const queueSame = Object.keys(sc.runs).every((arm) => sc.runs[arm].every((m, i) => m.wait_min_avg === wo[i].wait_min_avg));
check("queue wait same in every arm, as computed here", s.queue_same === queueSame, String(queueSame));

// energy-day.json
const en = ed.summary;
check("energy baseline kWh", s.energy.baseline_kwh === en.all_units_on.kwh.median, s.energy.baseline_kwh);
check("energy Lancar kWh", s.energy.lancar_kwh === en.lancar.kwh.median, s.energy.lancar_kwh);
check("energy percent saved and range", s.energy.saved_pct === en.lancar.saved_pct.median && s.energy.saved_pct_min === en.lancar.saved_pct.min && s.energy.saved_pct_max === en.lancar.saved_pct.max,
  s.energy.saved_pct + " (" + s.energy.saved_pct_min + " to " + s.energy.saved_pct_max + ")");
check("energy hours Seating B closed", s.energy.zone_closed_hours === en.lancar.seating_b_closed_hours.median, s.energy.zone_closed_hours);
check("energy comfort cost", s.energy.warm_person_min === en.lancar.warm_person_min.median && s.energy.warm_person_min_baseline === en.all_units_on.warm_person_min.median, s.energy.warm_person_min);
const warmLine = (ed.assumptions || []).find((a) => /warm_person_min/.test(a)) || "";
const warmAbove = /above (\d+(?:\.\d+)?) ?\u00b0/.exec(warmLine);
check("energy threshold read from the assumptions", s.energy.warm_above_c === (warmAbove ? Number(warmAbove[1]) : null), s.energy.warm_above_c);
check("energy days with more walk-outs", s.energy.more_walkout_days === ed.seeds_where_lancar_had_more_walkouts, s.energy.more_walkout_days);

// ---------- headline ----------
const h = P.headline(s);
const word = (n) => new RegExp("(^|[^0-9.])" + String(n).replace(".", "\\.") + "([^0-9.]|$)");
check("headline names the median without Lancar", word(sc.summary[WO].walkouts.median).test(h), h);
check("headline names the median with alerts", word(sc.summary[W].walkouts.median).test(h), h);
check("headline names the number of mornings", word(wo.length).test(h), h);
check("headline says simulated", /simulated/.test(h));
check("headline from numbers, not text: other numbers give another sentence",
  P.headline(Object.assign({}, s, { medians: { without_lancar: { walkouts: 5 }, alerts_only: { walkouts: 2 } } })).indexOf("5 walk-outs") >= 0);

// ---------- plot ----------
const svg = P.plotSVG(s);
check("plot is an svg with a 640-wide viewBox", /^<svg class="pf-plot-svg" viewBox="0 0 640 \d+"/.test(svg), svg.slice(0, 60));
const seedsInPlot = (svg.match(/data-seed="(\d+)"/g) || []).map((x) => Number(x.replace(/\D/g, "")));
check("one pair per seed in the plot", seedsInPlot.length === wo.length && wo.every((m) => seedsInPlot.indexOf(m.seed) >= 0), seedsInPlot.length);
check("two dots per seed (plus two in the legend)", count(svg, /<circle class="pf-dot-wo"/g) === wo.length + 1 && count(svg, /<circle class="pf-dot-w"/g) === wo.length + 1);
check("worse mornings drawn in the worse style", count(svg, /class="pf-pair pf-pair-worse"/g) === worse, count(svg, /class="pf-pair pf-pair-worse"/g));
worseSeeds.forEach((seed) => {
  const group = svg.split('data-seed="' + seed + '"')[1].split("</g>")[0];
  check("worse morning " + seed + " has the red line and red label", /pf-pair-worse/.test(group) && /pf-seedlab-worse/.test(group));
});
check("median ticks for both arms", /class="pf-med-wo"/.test(svg) && /class="pf-med-w"/.test(svg));
check("axis label and legend present", svg.indexOf("walk-outs per morning") >= 0 && svg.indexOf("without Lancar") >= 0 && svg.indexOf("with live alerts") >= 0);
const narrow = P.plotSVG(s, 340);
check("narrow plot draws at its own width", /viewBox="0 0 340 /.test(narrow) && count(narrow, /data-seed="/g) === wo.length);
function balanced(x) {
  const open = count(x, /<(svg|g|text|line|circle)\b/g);
  return open === count(x, /\/>/g) + count(x, /<\/(svg|g|text)>/g);
}
check("plot tags are balanced", balanced(svg) && balanced(narrow));
const css = read("web/css/proof.css");
const sizes = (css.match(/font-size:\s*(\d+)px/g) || []).map((x) => Number(x.replace(/\D/g, "")));
check("no font size under 11 px in proof.css", sizes.length > 0 && sizes.every((n) => n >= 11), sizes.join(","));
const cssClasses = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{[^}]*\}/g, "{}").match(/\.[a-z][\w-]*/g) || [];
check("every proof.css class is prefixed pf-", cssClasses.length > 0 && cssClasses.every((c) => c.indexOf(".pf-") === 0), cssClasses.filter((c) => c.indexOf(".pf-") !== 0).join(",") || cssClasses.length + " classes");
check("no gradients or shadows in proof.css", !/gradient|shadow/.test(css));

// ---------- pane text ----------
const html = P.paneHTML(s, { replay: true });
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
check("heading and SIMULATED tag", html.indexOf("What changed, measured") >= 0 && html.indexOf('<span class="tag tag-sim">SIMULATED</span>') >= 0);
check("better/worse sentence", text.indexOf("better in " + better + " of " + wo.length + " mornings, worse in " + worse) >= 0);
// Expected text is built from the files, so the check still holds after the results are regenerated.
const fA = (x) => (Math.round(x) === x ? String(x) : x.toFixed(1));
const tenths = (x) => Math.round(x * 10);
const mWo = sc.summary[WO], mW = sc.summary[W], enL = ed.summary.lancar, enB = ed.summary.all_units_on;
const figWalk = fA(mWo.walkouts.median) + " \u2192 " + fA(mW.walkouts.median) + " people";
const figDirty = "Table-minutes left dirty " + Math.round(mWo.dirty_table_min.median) + " \u2192 " + Math.round(mW.dirty_table_min.median);
const figEnergy = enB.kwh.median.toFixed(1) + " \u2192 " + enL.kwh.median.toFixed(1) + " kWh " + enL.saved_pct.median.toFixed(1) + "% less";
check("figure: walk-outs", text.indexOf(figWalk) >= 0, figWalk);
check("figure: table-minutes left dirty", text.indexOf(figDirty) >= 0, figDirty);
check("figure: air-conditioning energy", text.indexOf(figEnergy) >= 0, figEnergy);
check("ack delay stated as an assumption", text.indexOf("tap On it " + ba.ack_delay_s + " seconds") >= 0 && /assumption/.test(text));
check("replay button when asked", html.indexOf("Replay the " + wo.length + " mornings in this browser") >= 0);
check("no replay button otherwise", P.paneHTML(s, { replay: false }).indexOf("data-pf=\"replay\"") < 0);
const dA = mWo.drink_min_avg.median, dB = mW.drink_min_avg.median;
const drinkLine = tenths(dB) > tenths(dA) ? "Drinks take longer: the median wait from ordering to drink in hand goes from " + dA.toFixed(1) + " to " + dB.toFixed(1) + " minutes."
  : tenths(dB) === tenths(dA) ? "stays at " + dA.toFixed(1) + " minutes." : "goes from " + dA.toFixed(1) + " to " + dB.toFixed(1) + " minutes.";
check("cost list: drink wait as the numbers say", text.indexOf(drinkLine) >= 0 && (tenths(dB) > tenths(dA) || text.indexOf("Drinks take longer") < 0), drinkLine);
const worseLine = worse ? "Walk-outs went up on " + worse + " of " + wo.length + " mornings (morning " + worseSeeds[0] + ":" : "No morning had more walk-outs with Lancar";
check("cost list: mornings where Lancar was worse", text.indexOf(worseLine) >= 0, worseLine);
check("cost list: queue line only claims what the runs show", (text.indexOf("Lancar does not shorten the queue") >= 0) === queueSame, "queue same in every arm: " + queueSame);
const comfortLine = Math.round(enL.warm_person_min.median) + " person-minutes a day in a zone " + (warmAbove ? "above " + warmAbove[1] + " \u00b0C" : "that is too warm");
check("cost list: comfort cost from energy-day.json", text.indexOf(comfortLine) >= 0, comfortLine);
const moreDays = ed.seeds_where_lancar_had_more_walkouts;
check("cost list: energy days with more walk-outs", moreDays > 0 ? text.indexOf("On " + moreDays + " of " + ed.runs.lancar.length + " days") >= 0 : text.indexOf("energy rules also had more walk-outs") < 0, String(moreDays));
check("cost list: no cause stated that is not in the numbers", !/because|comes from/.test(text));
check("link to how-measured.md", html.indexOf('<a href="../results/how-measured.md">How this was measured</a>') >= 0);
const allText = [text, h, svg.replace(/<[^>]+>/g, " ")].join(" ");
check("no em or en dash", !/[\u2014\u2013]/.test(allText));
check("no exclamation mark", allText.indexOf("!") < 0);
check("no banned words", !/\b(seamless|leverage|empower|unlock|revolutioni[sz]e|cutting-edge|robust|powerful)\b|not just/i.test(allText), (allText.match(/\b(seamless|leverage|empower|unlock|revolutioni[sz]e|cutting-edge|robust|powerful)\b|not just/i) || [""])[0]);
check("no ringgit or CO2 figure", !/\bRM\s?\d|ringgit|CO2|CO\u2082/i.test(allText));
check("no em dash in proof.js or proof.css, written or escaped", !/\u2014|\\u2014/.test(read("web/js/proof.js") + css));

// ---------- missing input does not throw ----------
const partialBA = JSON.parse(JSON.stringify(ba));
delete partialBA.scenarios[ba.headline].runs;
const cases = [
  ["nothing", null, null], ["undefined", undefined, undefined], ["empty objects", {}, {}],
  ["headline names a missing scenario", { headline: "nope/table_rounds", scenarios: {} }, null],
  ["scenario without runs", partialBA, ed], ["no energy summary", ba, { runs: {} }], ["strings", "x", "y"]
];
for (const [name, a, b] of cases) {
  let err = null, out = null;
  try {
    out = P.summarize(a, b);
    P.headline(out); P.plotSVG(out); P.plotSVG(out, 300); P.paneHTML(out, { replay: true });
  } catch (e) { err = e.message; }
  check("missing input does not throw: " + name, err === null, err || "ok");
}
const empty = P.summarize(null, null);
check("missing file gives null parts", empty.medians === null && empty.walkouts === null && empty.pairs === null && empty.energy === null);
check("missing file: headline is empty", P.headline(empty) === "" && P.headline(null) === "" && P.headline(undefined) === "");
let plotThrew = null;
try { P.plotSVG(null); P.plotSVG(undefined); P.plotSVG({}); } catch (e) { plotThrew = e.message; }
check("plotSVG with nothing does not throw", plotThrew === null, plotThrew || "ok");
check("missing file: one plain sentence", /The results file did not load/.test(P.paneHTML(empty, { replay: true })) && P.paneHTML(empty).indexOf("<svg") < 0);
check("scenario without runs: medians still read, pairs null", P.summarize(partialBA, ed).medians[W].walkouts === sc.summary[W].walkouts.median && P.summarize(partialBA, ed).pairs === null);
check("no energy file: energy is null, figure says so", P.summarize(ba, null).energy === null && /energy results file did not load/.test(P.paneHTML(P.summarize(ba, null))));

// ---------- the replay, on the real simulator, as the button runs it ----------
// The hard checks compare the replay with LancarRuns.compare() run the way run-before-after.js runs it, on the
// simulator as it is now. Whether the stored file is still current is printed as a NOTE: a change to sim.js
// makes it stale until the script is rerun, and that is not a fault in proof.js.
const rctx = { console, Math, Date, JSON };
rctx.window = rctx;
vm.createContext(rctx);
for (const f of ["rng.js", "bus.js", "sim.js", "rules.js", "link.js", "runs.js", "proof.js"]) {
  vm.runInContext(read("web/js/" + f), rctx, { filename: f });
}
const forecast = JSON.parse(read("web/data/forecast.json"));
const RP = rctx.LancarProof, runs = rctx.LancarRuns;
const plan = RP.replayPlan(ba, forecast, runs);
// The script's own inputs, read from its source so this check follows it if it changes.
const script = read("web/tests/run-before-after.js");
const sMinutes = Number((/const MINUTES = (\d+)/.exec(script) || [])[1]);
const sCurve = /r\.date === "([\d-]+)" && r\.scenario === "(\w+)"/.exec(script) || [];
check("run-before-after.js inputs found", sMinutes > 0 && !!sCurve[1], sMinutes + " min, " + sCurve[1] + " " + sCurve[2]);
const sRows = forecast.rows.filter((r) => r.date === sCurve[1] && r.scenario === sCurve[2]);
// If the script starts passing another option to compare() (a new mode, a start time), the replay must learn it too.
const sCall = /LancarRuns\.compare\(\{([^}]*)\}\)/.exec(script);
const sOpts = sCall ? sCall[1].split(",").map((x) => x.split(":")[0].trim()).filter(Boolean).sort().join(",") : "";
check("run-before-after.js passes compare() only the options the replay mirrors", sOpts === "ackDelayS,minutes,rateCurve,rounds,scenario,seeds", sOpts || "compare() call not found");
const headKey = ba.headline.split("/");
check("replay plan: same inputs as run-before-after.js",
  plan && plan.scenario === headKey[0] && plan.rounds === (headKey[1] === "table_rounds") && plan.minutes === sMinutes && plan.ack_delay_s === ba.ack_delay_s &&
  JSON.stringify(plan.rate_curve) === JSON.stringify(sRows) && plan.seeds.join() === wo.map((m) => m.seed).join(),
  plan && JSON.stringify({ scenario: plan.scenario, rounds: plan.rounds, minutes: plan.minutes, ack: plan.ack_delay_s, curve: plan.rate_curve.length, seeds: plan.seeds.length }));
const probeSeeds = [plan.seeds[0]].concat(worseSeeds, [plan.seeds[plan.seeds.length - 1]]);
const viaScript = runs.compare({ seeds: probeSeeds, minutes: sMinutes, scenario: headKey[0] === "normal_day" ? undefined : headKey[0],
  ackDelayS: ba.ack_delay_s, rateCurve: sRows, rounds: headKey[1] === "table_rounds" });
const viaButton = probeSeeds.map((seed) => RP.replaySeed(runs, plan, seed));
check("replaySeed gives the same runs as LancarRuns.compare() with the script's inputs (seeds " + probeSeeds.join(", ") + ")",
  [WO, W].every((arm) => viaButton.every((r, i) => runs.KEYS.concat(["alerts", "dispatches"]).every((k) => r[arm][k] === viaScript.runs[arm][i][k]))));
check("replay plan is null without runs or forecast", RP.replayPlan(ba, null, runs) === null && RP.replayPlan(ba, forecast, null) === null && RP.replayPlan(null, forecast, runs) === null);
const done = { without_lancar: [], alerts_only: [] };
const t0 = Date.now();
plan.seeds.forEach((seed) => {
  const r = RP.replaySeed(runs, plan, seed);
  done.without_lancar.push(r.without_lancar);
  done.alerts_only.push(r.alerts_only);
});
const ms = Date.now() - t0;
const fresh = RP.compareReplay(RP.summarize(ba, ed), plan, done);
console.log("NOTE " + (fresh.same && fresh.runs_match ? "the current simulator reproduces results/before-after.json" :
  "the current simulator does NOT reproduce results/before-after.json; rerun node web/tests/run-before-after.js") +
  " (" + ms + " ms for " + plan.seeds.length + " seeds, two arms): " + fresh.text);
// The verdict itself, fed the stored runs (what an unchanged simulator returns) and then changed copies.
const storedDone = { without_lancar: sc.runs[WO], alerts_only: sc.runs[W] };
const cmp = RP.compareReplay(RP.summarize(ba, ed), plan, storedDone);
check("replay verdict: same result as the stored file", cmp.same && cmp.runs_match && /^Same result as the stored file/.test(cmp.text), cmp.text);
// Three mornings that were not worse become worse, so the worse count changes whatever the data.
const bent = JSON.parse(JSON.stringify(storedDone));
bent.alerts_only.filter((m, i) => m.walkouts <= bent.without_lancar[i].walkouts).slice(0, 3)
  .forEach((m) => { m.walkouts = bent.without_lancar.find((x) => x.seed === m.seed).walkouts + 1; });
const cmp2 = RP.compareReplay(RP.summarize(ba, ed), plan, bent);
check("replay verdict: a changed run is reported as a difference", !cmp2.same && !cmp2.runs_match && /^Differs from the stored file: /.test(cmp2.text), cmp2.text);
// One morning nudged below the median and still better than without Lancar: the medians and counts stay,
// so the verdict is "same result" but must not claim every morning matches.
const swap = JSON.parse(JSON.stringify(storedDone));
const lowMid = swap.alerts_only.map((m) => m.walkouts).sort((x, y) => x - y)[Math.floor((swap.alerts_only.length - 1) / 2)];
const swapI = swap.alerts_only.findIndex((m, i) => m.walkouts + 0.25 < lowMid && m.walkouts + 0.25 < swap.without_lancar[i].walkouts);
if (swapI >= 0) {
  swap.alerts_only[swapI].walkouts += 0.25;
  const cmpS = RP.compareReplay(RP.summarize(ba, ed), plan, swap);
  check("replay verdict: a morning that differs is named even when the medians agree",
    cmpS.same && !cmpS.runs_match && cmpS.text.indexOf("Walk-outs differ on 1 of " + wo.length + " mornings") >= 0, cmpS.text);
}
const many = JSON.parse(JSON.stringify(storedDone));
many.without_lancar.forEach((m) => { m.walkouts += 9; m.dirty_table_min += 50; m.drink_min_avg += 1; m.wait_min_avg += 1; });
const cmp3 = RP.compareReplay(RP.summarize(ba, ed), plan, many);
check("replay verdict: walk-outs first, at most three differences spelled out",
  /^Differs from the stored file: median walk-outs/.test(cmp3.text) && cmp3.diffs.length > 3 && cmp3.text.indexOf("and " + (cmp3.diffs.length - 3) + " more") >= 0, cmp3.text);

console.log(failed ? failed + " check(s) failed" : "ALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
