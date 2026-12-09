/* LancarEnergyUi: the energy panel. It feeds the live zone-state log to the energy engine
   (window.LancarEnergy = { plan, kwh }, per the contract), applies the actions it returns to the
   simulated shop, and shows what was done, why, and the kWh so far against "everything on at 24 °C". */
window.LancarEnergyUi = (function () {
  "use strict";

  var PLAN_EVERY = 15;       // ask the engine every 15 messages (30 simulated seconds)
  var LOG_KEEP = 35 * 30;    // keep 35 simulated minutes of messages for the engine to look back over
  var ZONES = ["queue", "pickup", "seat_a", "seat_b"];
  var ZONE_TITLE = { queue: "Queue", pickup: "Pickup", seat_a: "Seating A", seat_b: "Seating B" };
  var ACTION_TEXT = { close: "closed", reopen: "reopened", eco: "eco", off: "off", precool: "pre-cooling", on: "on" };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function clock(t) { return t.slice(11, 16); }

  function mount(root, opts) {
    var bus = opts.bus, sim = opts.sim, forecastRows = opts.forecastRows || [];
    var meterBus = opts.meterBus || bus; // the kWh count reads the shop's meters directly, so a slow link never loses energy
    var engine = window.LancarEnergy;
    var enabled = true;
    var log = [], chunk = [], count = 0, metered = 0;
    var total = { baseline: 0, lancar: 0 };
    var closed = {};
    var lastReason = {};
    var actions = [];
    var latest = null, drawQueued = false;
    var blind = false; // Lancar cannot see a seating zone right now: leave the air-conditioning as it is

    root.innerHTML = "";
    var panel = el("section", "panel");
    var h = el("div", "pl-head");
    h.appendChild(el("h2", null, "Air-conditioning by zone"));
    h.appendChild(el("span", "tag tag-standin", engine && engine.STANDIN ? "stand-in rules" : "energy engine"));
    h.appendChild(el("span", "tag", "simulated sensors"));
    panel.appendChild(h);
    if (!engine) {
      panel.appendChild(el("p", "note", "The energy engine has not loaded."));
      root.appendChild(panel);
      return {};
    }

    var sw = el("label", "en-switch");
    var box = document.createElement("input");
    box.type = "checkbox"; box.checked = true;
    sw.appendChild(box);
    sw.appendChild(document.createTextNode(" Let Lancar run the air-conditioning"));
    panel.appendChild(sw);

    var table = el("table", "grid");
    table.innerHTML = "<thead><tr><th>Zone</th><th>People</th><th>AC</th><th>Set to</th><th>Now</th><th>Draw</th><th>Why</th></tr></thead>";
    var body = el("tbody");
    var cells = {};
    ZONES.forEach(function (z) {
      var tr = el("tr");
      cells[z] = {};
      tr.appendChild(el("td", null, ZONE_TITLE[z]));
      ["people", "ac", "set", "temp", "kw", "why"].forEach(function (k) { cells[z][k] = tr.appendChild(el("td", k === "why" ? "en-why" : null, "")); });
      body.appendChild(tr);
    });
    table.appendChild(body);
    panel.appendChild(table);

    var totals = el("div", "en-totals");
    var tBase = el("div", "en-total"), tLan = el("div", "en-total"), tSave = el("div", "en-total en-save");
    totals.appendChild(tBase); totals.appendChild(tLan); totals.appendChild(tSave);
    panel.appendChild(totals);
    panel.appendChild(el("p", "note", "Compared with every unit left on at 24 °C, the baseline in this simulation. We have not put a ringgit or CO₂ figure on these kWh yet."));

    var listTitle = el("h3", null, "What Lancar changed");
    var list = el("ol", "log");
    var empty = el("p", "empty", engine.ENGINE_MODE
      ? "Nothing yet. A seating zone eases to " + engine.ECO_C + " °C after it has been empty for " + engine.ECO_AFTER_MIN + " minutes."
      : "Nothing yet. Seating B closes after it has been empty for 5 minutes, Seating A has room and no rush is forecast.");
    panel.appendChild(listTitle);
    panel.appendChild(empty);
    panel.appendChild(list);
    root.appendChild(panel);

    function apply(a, t) {
      if (a.action === "close") { sim.setZoneOpen(a.zone, false); closed[a.zone] = true; }
      else if (a.action === "reopen" || a.action === "precool") { sim.setZoneOpen(a.zone, true); closed[a.zone] = false; sim.setAc(a.zone, "on", a.setpoint_c); }
      else if (a.action === "eco") sim.setAc(a.zone, "eco", a.setpoint_c);
      else if (a.action === "off") sim.setAc(a.zone, "off");
      else if (a.action === "on") sim.setAc(a.zone, "on", a.setpoint_c);
      lastReason[a.zone] = a.reason;
      actions.unshift({ t: t, a: a });
      if (actions.length > 8) actions.pop();
      bus.publish("energy-action", a);
    }

    function releaseAll() {
      ZONES.forEach(function (z) {
        sim.setAc(z, "on", 24);
        if (closed[z]) { sim.setZoneOpen(z, true); closed[z] = false; }
        lastReason[z] = "";
      });
    }

    box.addEventListener("change", function () {
      enabled = box.checked;
      if (!enabled) releaseAll();
    });

    function onMeter(msg) {
      chunk.push(msg);
      if (++metered % PLAN_EVERY === 0) {
        var part = engine.kwh(chunk);
        total.baseline += part.baseline; total.lancar += part.lancar;
        chunk = [];
      }
    }

    function onZoneState(msg) {
      latest = msg;
      log.push(msg);
      if (log.length > LOG_KEEP) log.shift();
      if (++count % PLAN_EVERY === 0) {
        if (enabled && !blind) {
          var todo = engine.plan(log, forecastRows, { closed: closed }) || [];
          for (var i = 0; i < todo.length; i++) apply(todo[i], msg.t);
        }
      }
      if (!drawQueued) { drawQueued = true; requestAnimationFrame(draw); }
    }

    function draw() {
      drawQueued = false;
      if (!latest) return;
      var people = {};
      latest.zones.forEach(function (z) { people[z.id] = z.people; });
      latest.sensors.forEach(function (s) {
        var c = cells[s.zone];
        if (!c) return;
        c.people.textContent = people[s.zone];
        c.ac.textContent = (closed[s.zone] ? "closed · " : "") + s.ac;
        c.ac.className = "en-ac en-ac-" + s.ac;
        c.set.textContent = s.setpoint_c == null ? "" : s.setpoint_c + " °C";
        c.temp.textContent = s.temp_c.toFixed(1) + " °C";
        c.kw.textContent = s.kw.toFixed(1) + " kW";
        c.why.textContent = lastReason[s.zone] || (s.ac === "on" ? "in use" : "");
      });
      var saved = total.baseline - total.lancar;
      tBase.textContent = "All units on: " + total.baseline.toFixed(2) + " kWh";
      tLan.textContent = "With Lancar: " + total.lancar.toFixed(2) + " kWh";
      tSave.textContent = "Saved so far: " + saved.toFixed(2) + " kWh" + (total.baseline > 0 ? " (" + Math.round(100 * saved / total.baseline) + "%)" : "");
      empty.hidden = actions.length > 0;
      if (list.childElementCount !== actions.length || (actions[0] && list.firstChild && list.firstChild.getAttribute("data-t") !== actions[0].t)) {
        list.innerHTML = "";
        actions.forEach(function (x) {
          var li = el("li", "log-item"), head = el("div", "log-head");
          head.appendChild(el("time", null, clock(x.t)));
          head.appendChild(el("b", null, ZONE_TITLE[x.a.zone] + " " + (ACTION_TEXT[x.a.action] || x.a.action)));
          li.appendChild(head);
          li.appendChild(el("div", "log-why", x.a.reason));
          li.setAttribute("data-t", x.t);
          list.appendChild(li);
        });
      }
    }

    bus.subscribe("feed-health", function (h) { blind = !!(h && h.blind); });
    meterBus.subscribe("zone-state", onMeter);
    bus.subscribe("zone-state", onZoneState);
    return { totals: function () { return { baseline: total.baseline, lancar: total.lancar }; }, actions: function () { return actions.slice(); } };
  }

  return { mount: mount };
})();
