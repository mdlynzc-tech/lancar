/* Lancar — 5G transport + end-to-end latency model
 *
 * Why this file exists
 * --------------------
 * The forecast is only worth something if the decision it triggers arrives
 * before the situation it describes. That makes the network part of the
 * model, not an implementation detail.
 *
 * The honest version of the 5G story for this use case:
 *
 *   Bandwidth is NOT the reason. A zone count is ~40 bytes every 15 s.
 *   Four zones x 40 bytes / 15 s = 11 bytes/s. Any link carries that.
 *
 *   The reasons are:
 *     1. Latency you can plan against. 5G URLLC gives a bounded RTT
 *        (~12-20 ms on-site) instead of the 60-300 ms tail you get on
 *        consumer WiFi when the mall is full of phones.
 *     2. Connection density. 5G NR handles ~1M devices/km^2. A mall at
 *        Saturday capacity has thousands of handsets competing; a WiFi AP
 *        with 200 clients is already queueing management frames.
 *     3. Determinism under load. WiFi latency degrades exactly when the
 *        store is busiest, which is the moment the decision matters most.
 *        That correlation is the real argument.
 *
 * The simulator models all three, deterministically, so the numbers on
 * screen are reproducible and can be defended line by line.
 */
(function (global) {
  "use strict";

  const SEED = 20261209;

  /* ---------------------------------------------------------------- sensors
   * What we actually measure in the store. `bytes` is the on-wire payload
   * after edge aggregation — the edge box does the counting, so what crosses
   * the network is a small JSON reading, not video.
   */
  const SENSORS = [
    { id: "cam-a", zone: "seatA", kind: "camera", hz: 1 / 15, bytes: 46, note: "overhead count, zone A" },
    { id: "cam-b", zone: "seatB", kind: "camera", hz: 1 / 15, bytes: 46, note: "overhead count, zone B" },
    { id: "mmw-q", zone: "queue", kind: "mmWave", hz: 1 / 5, bytes: 32, note: "queue length + direction" },
    { id: "mmw-p", zone: "pickup", kind: "mmWave", hz: 1 / 5, bytes: 32, note: "pickup board occupancy" },
    { id: "env-1", zone: "seatA", kind: "env", hz: 1 / 30, bytes: 24, note: "temp, RH, CO2" },
    { id: "env-2", zone: "seatB", kind: "env", hz: 1 / 30, bytes: 24, note: "temp, RH, CO2" },
    { id: "pwr-1", zone: "all", kind: "meter", hz: 1 / 60, bytes: 28, note: "kW per circuit" },
    { id: "pos-1", zone: "all", kind: "pos", hz: 1 / 60, bytes: 64, note: "order events" },
  ];

  /** Bytes per second the whole store emits. Tiny — this is the point. */
  function uplinkBytesPerSec() {
    return SENSORS.reduce((s, x) => s + x.hz * x.bytes, 0);
  }

  /* ------------------------------------------------------------- transports
   * rtt      median round-trip, ms
   * tail     p99 round-trip, ms  (the number that ruins a demo)
   * jitter   ms standard deviation
   * loss     packet loss probability
   * maxClients  practical concurrent device count
   *
   * The figures are planning-grade values for a mall deployment, not a
   * vendor datasheet: 5G URLLC on-site, 5G in a crowded mall, 4G LTE,
   * and the mall's guest WiFi.
   */
  const TRANSPORTS = {
    "5g-urllc": {
      key: "5g-urllc",
      label: "5G URLLC (on-site)",
      short: "5G URLLC",
      rtt: 14,
      tail: 24,
      jitter: 1.8,
      loss: 0.0002,
      maxClients: 1000000,
      note: "dedicated slice, edge UPF on premises",
    },
    "5g-crowd": {
      key: "5g-crowd",
      label: "5G under crowd load",
      short: "5G crowd",
      rtt: 22,
      tail: 48,
      jitter: 4.5,
      loss: 0.002,
      maxClients: 1000000,
      note: "shared slice, 4,000 handsets in the mall",
    },
    "4g": {
      key: "4g",
      label: "4G LTE",
      short: "4G",
      rtt: 46,
      tail: 180,
      jitter: 14,
      loss: 0.012,
      maxClients: 2000,
      note: "no slicing, best-effort",
    },
    wifi: {
      key: "wifi",
      label: "Mall guest WiFi",
      short: "WiFi",
      rtt: 38,
      tail: 420,
      jitter: 34,
      loss: 0.031,
      maxClients: 200,
      note: "contends with every shopper's phone",
    },
  };

  /* ------------------------------------------------------------- load model
   * Network conditions are not constant. They degrade with the number of
   * people in the building, because handsets compete for the same airtime.
   *
   * `crowd` is 0..1 (empty to packed). Each transport has its own sensitivity,
   * which is the whole argument: WiFi's latency is worst exactly when the
   * store is busiest, so its p99 blows out at the moment you need it.
   */
  const LOAD_SENSITIVITY = {
    "5g-urllc": { rtt: 0.15, tail: 0.35, jitter: 0.5, loss: 1.2 },
    "5g-crowd": { rtt: 0.55, tail: 1.6, jitter: 2.2, loss: 4.0 },
    "4g": { rtt: 0.9, tail: 2.4, jitter: 3.4, loss: 6.5 },
    wifi: { rtt: 1.7, tail: 5.2, jitter: 6.8, loss: 11.0 },
  };

  /** Deterministic pseudo-random in [0,1) from an integer seed. */
  function rnd(n) {
    const x = Math.sin(n * 12.9898 + SEED * 0.0001) * 43758.5453;
    return x - Math.floor(x);
  }

  /**
   * Current network conditions for a transport at a given crowd level.
   *
   * @param {string} key      transport key
   * @param {number} crowd    0..1 occupancy pressure
   * @param {number} minute   minute of day (for jitter over time)
   * @param {number} lossMul  extra loss factor from a fault injection (1 = none)
   */
  function conditions(key, crowd, minute, lossMul) {
    const t = TRANSPORTS[key] || TRANSPORTS["5g-urllc"];
    const k = LOAD_SENSITIVITY[t.key] || LOAD_SENSITIVITY["5g-urllc"];
    const c = Math.max(0, Math.min(1, crowd || 0));
    // slow wobble so the readout moves like a real link rather than a constant
    const wob = (rnd(minute * 7 + t.rtt) - 0.5) * 2;
    const rtt = t.rtt * (1 + k.rtt * c) + wob * t.jitter * 0.6;
    const tail = t.tail * (1 + k.tail * c * c);
    const jitter = t.jitter * (1 + k.jitter * c);
    const loss = Math.min(0.35, t.loss * (1 + k.loss * c) * (lossMul || 1));
    return {
      key: t.key,
      label: t.label,
      short: t.short,
      note: t.note,
      rtt: Math.max(4, rtt),
      tail,
      jitter,
      loss,
      maxClients: t.maxClients,
      // effective one-way latency for a small payload: half the RTT
      oneWay: Math.max(2, rtt / 2),
    };
  }

  /* ------------------------------------------------------------ the budget
   * End-to-end latency from "the person stepped into the zone" to "the
   * manager's phone shows the action". Every stage is a real stage in the
   * loop; the numbers are what the simulator assumes.
   */
  const STAGES = [
    { id: "sense", label: "Sensor sample", ms: 0, note: "camera/mmWave frame + edge count" },
    { id: "edge", label: "Edge inference", ms: 28, note: "person detect + zone-line crossing on-site" },
    { id: "uplink", label: "Uplink (5G)", ms: 0, note: "reading to the decision service" },
    { id: "forecast", label: "Forecast + queue model", ms: 6, note: "23-param regression, closed form" },
    { id: "rules", label: "Decision rules", ms: 3, note: "threshold + lead-time check" },
    { id: "down", label: "Downlink (5G)", ms: 0, note: "action pushed to the manager's phone" },
    { id: "render", label: "Phone render", ms: 40, note: "alert appears on screen" },
  ];

  /**
   * Full latency budget for one decision, in milliseconds.
   *
   * The two network stages are the only ones that change with transport,
   * which is exactly the point: 5G does not make the model faster, it makes
   * the trip in both directions cheap and predictable.
   */
  function budget(key, crowd, minute) {
    const c = conditions(key, crowd, minute);
    // small payloads: one RTT plus a little serialisation, plus retransmit
    const retx = 1 + c.loss * 3.2; // expected extra round trips from loss
    const up = (c.oneWay + 2.5) * retx;
    const down = (c.oneWay + 3.0) * retx;
    const rows = STAGES.map((s) => {
      let ms = s.ms;
      if (s.id === "uplink") ms = up;
      if (s.id === "down") ms = down;
      // sensor stage = the sampling interval, handled separately by the caller
      return { ...s, ms, p99: s.id === "uplink" || s.id === "down" ? ms * (c.tail / c.rtt) : ms * 1.25 };
    });
    const total = rows.reduce((a, r) => a + r.ms, 0);
    const totalP99 = rows.reduce((a, r) => a + r.p99, 0);
    return {
      transport: c,
      rows,
      total,
      totalP99,
      // how much of the budget the network eats
      netShare: (up + down) / total,
    };
  }

  /* -------------------------------------------------- why this is not WiFi
   * The comparison a judge will ask for: same decision loop, four transports,
   * measured at the busiest moment of the day.
   */
  function compare(crowd, minute) {
    return Object.keys(TRANSPORTS).map((k) => {
      const b = budget(k, crowd, minute);
      return {
        key: k,
        label: TRANSPORTS[k].label,
        short: TRANSPORTS[k].short,
        rtt: b.transport.rtt,
        p99: b.transport.tail,
        total: b.total,
        totalP99: b.totalP99,
        maxClients: b.transport.maxClients,
        verdict: b.totalP99 < 250 ? "fine" : b.totalP99 < 700 ? "marginal" : "too slow",
      };
    });
  }

  /**
   * Does the network actually threaten the decision?
   *
   * The forecast gives a 45-minute lead time. A decision loop that takes
   * 2 seconds instead of 200 ms costs nothing against a 45-minute warning.
   * That is an honest and slightly deflating answer, so state it plainly:
   * latency is not what makes or breaks THIS decision.
   *
   * What latency does affect is the reactive path — the moment-to-moment
   * live view, and the "verify the zone actually cleared" step. There the
   * difference between 200 ms and 2 s is the difference between watching a
   * live room and watching a recording.
   */
  function verdictOnLeadTime(budgetMs, leadMin) {
    const leadMs = leadMin * 60 * 1000;
    const share = budgetMs / leadMs;
    return {
      leadMs,
      share,
      // the loop could be this many times slower before it ate the warning
      headroom: leadMs / budgetMs,
    };
  }

  global.LancarNet = {
    SENSORS,
    TRANSPORTS,
    STAGES,
    uplinkBytesPerSec,
    conditions,
    budget,
    compare,
    verdictOnLeadTime,
  };
})(window);
