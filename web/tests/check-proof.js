// Headless checks for web/js/proof.js (the Results pane). Run from the repo root: node web/tests/check-proof.js
// Reads the real results files, so a rerun of run-before-after.js or run-energy-day.js is checked as well.
// Every expected number is read from the files, never typed in here.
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
const show = (x) => String(Math.round(x * 100) / 100);
const hund = (x) => Math.round(x * 100);

// ---------- loads with no window and no document, one global ----------
const ctx = { console };
vm.createContext(ctx);
let threw = null;
try { vm.runInContext(read("web/js/proof.js"), ctx, { filename: "proof.js" }); } catch (e) { threw = e.message; }
check("loads without window or document", threw === null, threw || "ok");
check("one global, LancarProof", Object.keys(ctx).sort().join(",") === "LancarProof,console", Object.keys(ctx).sort().join(","));
const P = ctx.LancarProof;
check("public functions", ["summarize", "headline", "plotSVG", "paneHTML", "replayPlan", "replaySeed", "compareReplay", "mount"].every((k) => typeof P[k] === "function"));

// ---------- which block the pane shows ----------
const ba = JSON.parse(read("results/before-after.json"));
const ed = JSON.parse(read("results/energy-day.json"));
const s = P.summarize(ba, ed);
const WO = "without_lancar", W = "alerts_only", COP = "crew_order_point";
const hasHoldout = !!(ba.holdout_seeds_61_90 && ba.holdout_seeds_61_90.runs);
const blk = hasHoldout ? ba.holdout_seeds_61_90 : ba.scenarios[ba.headline];
const tune = ba.scenarios[ba.headline];
check("shows the hold-out block when the file has one", s.dataset === (hasHoldout ? "holdout" : "headline"), s.dataset);
const seedList = blk.runs[WO].map((m) => m.seed);
check("seed range read from the runs", s.seeds[0] === Math.min(...seedList) && s.seeds[1] === Math.max(...seedList), s.seeds.join(" to "));
if (hasHoldout) {
  check("tuning mornings' lost medians kept beside the hold-out", s.tune_lost.without === tune.summary[WO].lost.median && s.tune_lost.with === tune.summary[W].lost.median,
    s.tune_lost.without + " and " + s.tune_lost.with);
}

// ---------- medians and counts ----------
const KEYS = ["lost", "turned_away", "walkouts", "served", "dirty_table_min", "drink_min_avg", "wait_min_avg"];
for (const arm of [WO, W, COP]) {
  if (!blk.summary[arm]) continue;
  for (const k of KEYS) check("stored median " + arm + " " + k, s.medians[arm][k] === blk.summary[arm][k].median, s.medians[arm][k] + " vs " + blk.summary[arm][k].median);
}
// Medians recomputed from the per-seed runs, with the summary removed, match the stored summary.
const noSummary = JSON.parse(JSON.stringify(ba));
delete (hasHoldout ? noSummary.holdout_seeds_61_90 : noSummary.scenarios[ba.headline]).summary;
const s2 = P.summarize(noSummary, ed);
for (const arm of [WO, W]) {
  for (const k of KEYS) check("median from runs " + arm + " " + k, s2.medians[arm][k] === blk.summary[arm][k].median, s2.medians[arm][k] + " vs " + blk.summary[arm][k].median);
}

// Lower/higher/same counted here, independently, from the per-seed runs.
const wo = blk.runs[WO], wi = blk.runs[W];
const bySeed = {};
wi.forEach((m) => { bySeed[m.seed] = m; });
function counts(key, up) {
  const c = { better: 0, worse: 0, same: 0, worseSeeds: [] };
  wo.forEach((m) => {
    const a = m[key], b = bySeed[m.seed][key];
    if (up ? b > a : b < a) c.better++;
    else if (a === b) c.same++;
    else { c.worse++; c.worseSeeds.push(m.seed); }
  });
  return c;
}
const lostC = counts("lost"), walkC = counts("walkouts"), drinkC = counts("drink_min_avg"), servedC = counts("served", true), dirtyC = counts("dirty_table_min");
check("lost: lower / higher / same counts", s.lost.better === lostC.better && s.lost.worse === lostC.worse && s.lost.same === lostC.same,
  s.lost.better + "/" + s.lost.worse + "/" + s.lost.same);
check("lost: lower count equals seeds_better_than_without", s.lost.better === blk.seeds_better_than_without[W].lost && s.lost.matches_stored === true,
  s.lost.better + " vs " + blk.seeds_better_than_without[W].lost);
check("lost: worse mornings listed", JSON.stringify(s.lost.worse_seeds.map((p) => p.seed)) === JSON.stringify(lostC.worseSeeds), JSON.stringify(lostC.worseSeeds));
check("walk-outs counts", s.walkouts.better === walkC.better && s.walkouts.worse === walkC.worse && walkC.better === blk.seeds_better_than_without[W].walkouts);
check("drink wait counts", s.drink.worse === drinkC.worse && drinkC.better === blk.seeds_better_than_without[W].drink_min_avg, drinkC.worse + " longer");
check("drinks served counts (more is better)", s.served.better === servedC.better && servedC.better === blk.seeds_better_than_without[W].served, servedC.better);
check("dirty tables counts", s.dirty_tables.better === dirtyC.better && dirtyC.better === blk.seeds_better_than_without[W].dirty_table_min, dirtyC.better);
check("one pair per seed, holding customers lost", s.pairs.length === wo.length && s.pairs.every((p) => p.without === wo.find((m) => m.seed === p.seed).lost && p.with === bySeed[p.seed].lost));
check("ack delay read from the file", s.ack_delay_s === ba.ack_delay_s, s.ack_delay_s);
const balk = /(\d+) or more (?:people )?(?:are )?queueing/.exec((ba.metrics && ba.metrics.turned_away) || "");
check("queue length at which customers do not join, read from the file", s.balk_at === (balk ? Number(balk[1]) : null), s.balk_at);

// energy-day.json
const enL = ed.summary.lancar, enB = ed.summary.all_units_on;
check("energy medians", s.energy.baseline_kwh === enB.kwh.median && s.energy.lancar_kwh === enL.kwh.median && s.energy.saved_pct === enL.saved_pct.median);
check("energy comfort cost and walk-out days", s.energy.warm_person_min === enL.warm_person_min.median && s.energy.more_walkout_days === ed.seeds_where_lancar_had_more_walkouts);
const warmLine = (ed.assumptions || []).find((a) => /warm_person_min/.test(a)) || "";
const warmAbove = /above (\d+(?:\.\d+)?) ?°/.exec(warmLine);
check("energy threshold read from the assumptions", s.energy.warm_above_c === (warmAbove ? Number(warmAbove[1]) : null), s.energy.warm_above_c);

// ---------- headline ----------
const h = P.headline(s);
const word = (n) => new RegExp("(^|[^0-9.])" + String(n).replace(".", "\\.") + "([^0-9.]|$)");
check("headline names lost without Lancar", word(show(blk.summary[WO].lost.median)).test(h), h);
check("headline names lost with alerts", word(show(blk.summary[W].lost.median)).test(h), h);
check("headline names the mornings", h.indexOf(s.seeds[0] + " to " + s.seeds[1]) >= 0 && /customers/.test(h));

// ---------- plot ----------
const svg = P.plotSVG(s);
check("plot is an svg with a 640-wide viewBox", /^<svg class="pf-plot-svg" viewBox="0 0 640 \d+"/.test(svg), svg.slice(0, 60));
const seedsInPlot = (svg.match(/data-seed="(\d+)"/g) || []).map((x) => Number(x.replace(/\D/g, "")));
check("one pair per seed in the plot", seedsInPlot.length === wo.length && wo.every((m) => seedsInPlot.indexOf(m.seed) >= 0), seedsInPlot.length);
check("two dots per seed (plus two in the legend)", count(svg, /<circle class="pf-dot-wo"/g) === wo.length + 1 && count(svg, /<circle class="pf-dot-w"/g) === wo.length + 1);
check("mornings where Lancar lost more drawn red", count(svg, /class="pf-pair pf-pair-worse"/g) === lostC.worse, count(svg, /class="pf-pair pf-pair-worse"/g));
lostC.worseSeeds.forEach((seed) => {
  const group = svg.split('data-seed="' + seed + '"')[1].split("</g>")[0];
  check("worse morning " + seed + " has the red line and red label", /pf-pair-worse/.test(group) && /pf-seedlab-worse/.test(group));
});
check("axis label, legend and median ticks", svg.indexOf("customers lost per morning") >= 0 && svg.indexOf("without Lancar") >= 0 && /class="pf-med-wo"/.test(svg) && /class="pf-med-w"/.test(svg));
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
check("no gradients, shadows or new colours in proof.css", !/gradient|shadow|#[0-9a-f]{3,6}\b|rgb\(/i.test(css));

// ---------- pane text ----------
const html = P.paneHTML(s, { replay: true });
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
check("heading and SIMULATED tag", html.indexOf("With and without Lancar") >= 0 && html.indexOf('<span class="tag tag-sim">SIMULATED</span>') >= 0);
if (hasHoldout) {
  const tr = s.tune_seeds[0] + " to " + s.tune_seeds[1], hr = s.seeds[0] + " to " + s.seeds[1];
  check("says which mornings, and gives the tuning mornings' medians",
    text.indexOf("on mornings " + tr + ", then ran them once on mornings " + hr) >= 0 &&
    text.indexOf(show(tune.summary[WO].lost.median) + " customers lost without Lancar and " + show(tune.summary[W].lost.median) + " with it") >= 0);
}
const S = blk.summary;
const figs = [
  "Customers lost per rush morning " + show(S[WO].lost.median) + " → " + show(S[W].lost.median) + " people",
  "did not join the queue " + show(S[WO].turned_away.median) + " → " + show(S[W].turned_away.median),
  "left with no seat " + show(S[WO].walkouts.median) + " → " + show(S[W].walkouts.median),
  "Drinks served per rush morning " + show(S[WO].served.median) + " → " + show(S[W].served.median) + " drinks",
  "Table-minutes left dirty " + Math.round(S[WO].dirty_table_min.median) + " → " + Math.round(S[W].dirty_table_min.median),
  "Air-conditioning per day " + enB.kwh.median.toFixed(1) + " → " + enL.kwh.median.toFixed(1) + " kWh " + enL.saved_pct.median.toFixed(1) + "% less"
];
figs.forEach((f) => check("figure: " + f, text.indexOf(f) >= 0));
check("figures in the asked order", figs.filter((f, i) => i !== 1 && i !== 2).map((f) => text.indexOf(f)).every((x, i, a) => i === 0 || x > a[i - 1]));
check("lost sentence", text.indexOf("Customers lost: lower with Lancar on " + lostC.better + " of " + wo.length + " mornings, higher on " + lostC.worse + ", the same on " + lostC.same + ".") >= 0);
const dA = S[WO].drink_min_avg.median, dB = S[W].drink_min_avg.median;
check("cost: drink wait, both medians and longer mornings", hund(dB) > hund(dA)
  ? text.indexOf("from " + show(dA) + " to " + show(dB) + " minutes, and the wait was longer on " + drinkC.worse + " of " + wo.length + " mornings") >= 0
  : text.indexOf("Drinks take longer") < 0);
const wA = S[WO].walkouts.median, wB = S[W].walkouts.median;
check("cost: left with no seat", text.indexOf("fewer on " + walkC.better + " of " + wo.length + " mornings and more on " + walkC.worse) >= 0 &&
  (hund(wB) >= hund(wA)) === (text.indexOf("Lancar does not reduce the number who left with no seat") >= 0));
check("cost: the queue assumption stated", balk ? text.indexOf("finds " + balk[1] + " or more people queueing does not join") >= 0 : true);
check("cost: queue wait, both medians", text.indexOf(show(S[WO].wait_min_avg.median) + " to " + show(S[W].wait_min_avg.median) + " minutes") >= 0 ||
  text.indexOf("stays at " + show(S[WO].wait_min_avg.median)) >= 0);
check("no claim that the queue is unchanged", text.indexOf("does not shorten the queue") < 0);
check("cost: comfort cost from energy-day.json", text.indexOf(Math.round(enL.warm_person_min.median) + " minutes a day in a zone") >= 0);
if (S[COP]) {
  check("crew order point: served and lost beside Lancar's",
    text.indexOf("(" + show(S[COP].served.median) + " against " + show(S[W].served.median) + " with Lancar)") >= 0 &&
    text.indexOf("(" + show(S[COP].lost.median) + " against " + show(S[W].lost.median) + ")") >= 0);
  const close = Math.abs(S[COP].served.median - S[W].served.median) <= 0.05 * S[W].served.median;
  check("crew order point: wording follows the numbers", (text.indexOf("about as many drinks") >= 0) === close &&
    (text.indexOf("loses more customers") >= 0) === (S[COP].lost.median > S[W].lost.median));
}
check("replay button names the mornings", html.indexOf("Replay mornings " + s.seeds[0] + " to " + s.seeds[1] + " in this browser") >= 0);
check("no replay button otherwise", P.paneHTML(s, { replay: false }).indexOf('data-pf="replay"') < 0);
check("link to how-measured.md", html.indexOf('results/how-measured.md">Method and assumptions</a>') >= 0);

// Copy rules, on everything the pane and the plot say.
const allText = [text, h, svg.replace(/<[^>]+>/g, " ")].join(" ");
const sentences = html.replace(/<h[23][^>]*>[\s\S]*?<\/h[23]>/g, " ").replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
  .split(/(?<=[.:])\s+/).map((x) => x.trim()).filter(Boolean);
check("no em or en dash", !/[—–]/.test(allText));
check("no exclamation mark", allText.indexOf("!") < 0);
check("no -ly adverbs, just, really or actually", !/\b[a-z]+ly\b|\bjust\b|\breally\b|\bactually\b/i.test(allText), (allText.match(/\b[a-z]+ly\b|\bjust\b|\breally\b|\bactually\b/i) || [""])[0]);
check("no every, always or never", !/\b(every|always|never)\b/i.test(allText), (allText.match(/\b(every|always|never)\b/i) || [""])[0]);
check("no sentence starts with What, When, Why or How", sentences.every((x) => !/^(What|When|Why|How)\b/.test(x)), sentences.filter((x) => /^(What|When|Why|How)\b/.test(x)).join(" | "));
check("no banned words", !/\b(seamless|leverage|empower|unlock|revolutioni[sz]e|cutting-edge|robust|powerful)\b|not just|it's/i.test(allText));
check("no ringgit or CO2 figure", !/\bRM\s?\d|ringgit|CO2|CO₂/i.test(allText));
check("no em dash in proof.js or proof.css, written or escaped", !/—|\\u2014/.test(read("web/js/proof.js") + css));

// ---------- missing input does not throw ----------
const partialBA = JSON.parse(JSON.stringify(ba));
delete (hasHoldout ? partialBA.holdout_seeds_61_90 : partialBA.scenarios[ba.headline]).runs;
const noHoldout = JSON.parse(JSON.stringify(ba));
delete noHoldout.holdout_seeds_61_90;
const cases = [
  ["nothing", null, null], ["undefined", undefined, undefined], ["empty objects", {}, {}],
  ["headline names a missing scenario", { headline: "nope/table_rounds", scenarios: {} }, null],
  ["block without runs", partialBA, ed], ["no energy summary", ba, { runs: {} }], ["strings", "x", "y"], ["no hold-out block", noHoldout, ed]
];
for (const [name, a, b] of cases) {
  let err = null;
  try {
    const out = P.summarize(a, b);
    P.headline(out); P.plotSVG(out); P.plotSVG(out, 300); P.paneHTML(out, { replay: true });
  } catch (e) { err = e.message; }
  check("missing input does not throw: " + name, err === null, err || "ok");
}
const fallback = P.summarize(noHoldout, ed);
check("no hold-out block: falls back to the headline scenario", fallback.dataset === "headline" && fallback.medians[W].lost === tune.summary[W].lost.median);
const empty = P.summarize(null, null);
check("missing file gives null parts", empty.medians === null && empty.lost === null && empty.pairs === null && empty.energy === null);
check("missing file: headline is empty", P.headline(empty) === "" && P.headline(null) === "" && P.headline(undefined) === "");
let plotThrew = null;
try { P.plotSVG(null); P.plotSVG(undefined); P.plotSVG({}); } catch (e) { plotThrew = e.message; }
check("plotSVG with nothing does not throw", plotThrew === null, plotThrew || "ok");
check("missing file: one plain sentence", /The results file did not load/.test(P.paneHTML(empty, { replay: true })) && P.paneHTML(empty).indexOf("<svg") < 0);
check("no energy file: energy is null, figure says so", P.summarize(ba, null).energy === null && /energy results file did not load/.test(P.paneHTML(P.summarize(ba, null))));

// ---------- the replay, on the real simulator, as the button runs it ----------
// The hard checks compare the replay with LancarRuns.compare() run the way run-before-after.js runs the shown
// block, on the simulator as it is now. Whether the stored file is still current is printed as a NOTE.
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
// The compare() call that made the shown block: the hold-out call when there is one, else the scenario loop.
const sCall = hasHoldout ? /LancarRuns\.compare\(\{\s*seeds:\s*holdoutSeeds,([^}]*)\}\)/.exec(script) : /LancarRuns\.compare\(\{([^}]*)\}\)/.exec(script);
const sOpts = sCall ? ("seeds," + sCall[1]).split(",").map((x) => x.split(":")[0].trim()).filter(Boolean) : [];
check("run-before-after.js passes compare() only the options the replay mirrors",
  sOpts.slice().sort().join(",") === "ackDelayS,minutes,rateCurve,rounds,scenario,seeds", sOpts.join(",") || "compare() call not found");
const headKey = ba.headline.split("/");
if (hasHoldout && sCall) {
  const lit = /scenario:\s*"(\w+)"/.exec(sCall[1]), rnd = /rounds:\s*(true|false)/.exec(sCall[1]);
  check("hold-out call uses the headline scenario and crew habit", lit && lit[1] === headKey[0] && rnd && (rnd[1] === "true") === (headKey[1] === "table_rounds"), sCall[1].trim());
}
check("replay plan: same inputs as run-before-after.js",
  plan && plan.scenario === headKey[0] && plan.rounds === (headKey[1] === "table_rounds") && plan.minutes === sMinutes && plan.ack_delay_s === ba.ack_delay_s &&
  JSON.stringify(plan.rate_curve) === JSON.stringify(sRows) && plan.seeds.join() === seedList.join(),
  plan && JSON.stringify({ dataset: plan.dataset, scenario: plan.scenario, rounds: plan.rounds, minutes: plan.minutes, ack: plan.ack_delay_s, curve: plan.rate_curve.length, seeds: plan.seeds[0] + "-" + plan.seeds[plan.seeds.length - 1] }));
const probeSeeds = [plan.seeds[0]].concat(lostC.worseSeeds, [plan.seeds[plan.seeds.length - 1]]);
const viaScript = runs.compare({ seeds: probeSeeds, minutes: sMinutes, scenario: headKey[0] === "normal_day" ? undefined : headKey[0], ackDelayS: ba.ack_delay_s, rateCurve: sRows, rounds: headKey[1] === "table_rounds" });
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
const storedDone = { without_lancar: wo, alerts_only: wi };
const cmp = RP.compareReplay(RP.summarize(ba, ed), plan, storedDone);
check("replay verdict: same result as the stored file", cmp.same && cmp.runs_match && /^Same result as the stored file/.test(cmp.text), cmp.text);
// Three mornings that were not worse become worse, so the higher count changes whatever the data.
const bent = JSON.parse(JSON.stringify(storedDone));
bent.alerts_only.filter((m, i) => m.lost <= bent.without_lancar[i].lost).slice(0, 3)
  .forEach((m) => { m.lost = bent.without_lancar.find((x) => x.seed === m.seed).lost + 1; });
const cmp2 = RP.compareReplay(RP.summarize(ba, ed), plan, bent);
check("replay verdict: a changed run is reported as a difference", !cmp2.same && !cmp2.runs_match && /^Differs from the stored file: /.test(cmp2.text), cmp2.text);
// One morning nudged below the lower-middle value and still lower than without Lancar: medians and counts stay.
const swap = JSON.parse(JSON.stringify(storedDone));
const lowMid = swap.alerts_only.map((m) => m.lost).sort((x, y) => x - y)[Math.floor((swap.alerts_only.length - 1) / 2)];
const swapI = swap.alerts_only.findIndex((m, i) => m.lost + 0.25 < lowMid && m.lost + 0.25 < swap.without_lancar[i].lost);
if (swapI >= 0) {
  swap.alerts_only[swapI].lost += 0.25;
  const cmpS = RP.compareReplay(RP.summarize(ba, ed), plan, swap);
  check("replay verdict: a morning that differs is named even when the medians agree",
    cmpS.same && !cmpS.runs_match && cmpS.text.indexOf("Customers lost differ on 1 of " + wo.length + " mornings") >= 0, cmpS.text);
}
const many = JSON.parse(JSON.stringify(storedDone));
many.without_lancar.forEach((m) => { m.lost += 9; m.dirty_table_min += 50; m.drink_min_avg += 1; m.wait_min_avg += 1; });
const cmp3 = RP.compareReplay(RP.summarize(ba, ed), plan, many);
check("replay verdict: customers lost first, at most three differences spelled out",
  /^Differs from the stored file: median customers lost/.test(cmp3.text) && cmp3.diffs.length > 3 && cmp3.text.indexOf("and " + (cmp3.diffs.length - 3) + " more") >= 0, cmp3.text);

console.log(failed ? failed + " check(s) failed" : "ALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
