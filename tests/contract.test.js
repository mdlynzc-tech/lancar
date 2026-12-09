const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const base = path.resolve(__dirname, '..');
const contract = require('../energy/energy.js');
const engine = require('../src/energy/engine.js');
const savings = require('../src/energy/savings.js');
const scenarios = require('../src/data/scenarios.js');

// Fixtures exactly as supplied in the contract files.
const ack = { id: 'a-0123', by: 'Dina', status: 'on_it', t: '2026-12-09T12:31:12+08:00' };
const alert = {
  id: 'a-0123', type: 'clear_tables', zone: 'seat_a', to: 'Dina',
  why: '3 dirty tables, 2 groups waiting', t: '2026-12-09T12:31:07+08:00'
};
const energyPlanExample = [
  { zone: 'seat_b', action: 'close', setpoint_c: 24, reason: 'everyone fits in Seating A, no rush forecast in next 30 min' },
  { zone: 'seat_b', action: 'eco', setpoint_c: 26, reason: 'empty 12 min, no rush forecast in next 30 min' },
  { zone: 'seat_b', action: 'reopen', setpoint_c: 24, reason: 'rush forecast in 30 min, pre-cooling' }
];
const rosterExample = [{ hour: 12, crew_needed: 5, crew_planned: 5, part_timers: 1 }];

function zoneState() {
  return scenarios.basePayload();
}

test('contract fixtures parse and identify the energy-relevant record', () => {
  assert.equal(ack.status, 'on_it');
  assert.equal(alert.zone, 'seat_a');
  assert.equal(rosterExample[0].crew_planned, 5);
  assert.equal(energyPlanExample.length, 3);
  assert.equal(zoneState().zones.length, 4);
});

test('source modules really export plan() and kwh(), not just the compatibility wrapper', () => {
  assert.equal(typeof engine.plan, 'function');
  assert.equal(typeof savings.kwh, 'function');
  assert.notStrictEqual(engine.plan, contract.plan);
  assert.notStrictEqual(savings.kwh, contract.kwh);
});

test('energy/energy.js exposes exactly plan and kwh on the global contract object', () => {
  assert.equal(typeof globalThis.LancarEnergy.plan, 'function');
  assert.equal(typeof globalThis.LancarEnergy.kwh, 'function');
  assert.deepEqual(Object.keys(contract).sort(), ['kwh', 'plan']);
});

test('plan returns the contract action array with exact field names', () => {
  const result = contract.plan(zoneState(), null);
  assert.ok(Array.isArray(result));
  assert.equal(result.length, 4);
  result.forEach((item) => {
    assert.deepEqual(Object.keys(item).sort(), ['action', 'reason', 'setpoint_c', 'zone']);
    assert.ok(['close', 'eco', 'reopen'].includes(item.action));
    assert.equal(typeof item.setpoint_c, 'number');
    assert.equal(typeof item.reason, 'string');
  });
  assert.deepEqual(result.map((item) => item.zone), ['queue', 'pickup', 'seat_a', 'seat_b']);
});

test('plan only ever returns close, eco or reopen across all six scenarios', () => {
  ['normal', 'short_vacancy', 'extended_vacancy', 'upcoming_rush', 'elevated_co2', 'missing_sensor']
    .forEach((id) => {
      const payload = scenarios.buildScenario(id);
      const forecast = id === 'upcoming_rush'
        ? [{ zone: 'seat_b', minutes_until_rush: 20, predicted_demand: 'high' }]
        : null;
      contract.plan(payload, forecast).forEach((item) => {
        assert.ok(['close', 'eco', 'reopen'].includes(item.action), id + ' produced ' + item.action);
        assert.equal(typeof item.setpoint_c, 'number');
      });
    });
});

test('plan matches the contract eco example: seat_b empty 12 min, no rush', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 12;
  const seatB = contract.plan(state, null).find((item) => item.zone === 'seat_b');
  assert.equal(seatB.action, 'eco');
  assert.equal(seatB.setpoint_c, 26);
  assert.match(seatB.reason, /12 minutes/);
});

test('plan matches the contract pre-cooling example: rush forecast in 30 min', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 12;
  const forecast = [{ zone: 'seat_b', minutes_until_rush: 30, predicted_demand: 'high' }];
  const seatB = contract.plan(state, forecast).find((item) => item.zone === 'seat_b');
  assert.equal(seatB.action, 'reopen');
  assert.equal(seatB.setpoint_c, 24);
  assert.match(seatB.reason, /30 minutes/);
});

test('plan preserves CO2 priority, vacancy rules and manager overrides', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 35;
  scenarios.sensorOf(state, 'seat_b').co2_ppm = 1250;
  assert.equal(contract.plan(state, null)[3].action, 'reopen');
  assert.match(contract.plan(state, null)[3].reason, /CO2/);

  const clean = zoneState();
  scenarios.zoneOf(clean, 'seat_b').empty_duration_minutes = 35;
  assert.equal(contract.plan(clean, null)[3].action, 'close');
  assert.equal(contract.plan(clean, null, {
    overrides: { seat_b: { status: 'dismissed' } }
  })[3].action, 'reopen');
});

test('forecast is optional: the pasted action array is not mistaken for demand data', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 12;
  const result = contract.plan(state, energyPlanExample).find((item) => item.zone === 'seat_b');
  assert.equal(result.action, 'eco');
  assert.equal(result.reason.includes('rush'), false);
});

test('kwh integrates real kW readings by elapsed time and returns exactly two fields', () => {
  const first = zoneState();
  first.t = '2026-12-09T12:31:05+08:00';
  const second = zoneState();
  second.t = '2026-12-09T12:41:05+08:00';
  scenarios.sensorOf(second, 'seat_b').kw = 0.8;
  scenarios.sensorOf(second, 'seat_b').kw_baseline = 1.6;

  const result = contract.kwh([first, second]);
  assert.deepEqual(Object.keys(result).sort(), ['baseline', 'lancar']);
  assert.ok(Math.abs(result.baseline - 1.6 / 6) < 1e-9);
  assert.ok(Math.abs(result.lancar - 0.2) < 1e-9);
});

test('kwh handles missing, invalid, duplicate and out-of-order readings safely', () => {
  assert.deepEqual(contract.kwh(null), { baseline: 0, lancar: 0 });
  assert.deepEqual(contract.kwh([zoneState()]), { baseline: 0, lancar: 0 });

  const bad = zoneState();
  bad.t = 'not-a-timestamp';
  assert.deepEqual(contract.kwh([zoneState(), bad]), { baseline: 0, lancar: 0 });

  const duplicate = zoneState();
  duplicate.t = '2026-12-09T12:41:05+08:00';
  duplicate.sensors.push({ zone: 'seat_b', kw: 999, kw_baseline: 999 });
  assert.ok(Math.abs(contract.kwh([zoneState(), duplicate]).lancar - 1.6 / 6) < 1e-9);

  const reversed = contract.kwh([duplicate, zoneState()]);
  assert.deepEqual(reversed, { baseline: 0, lancar: 0 });

  const negative = zoneState();
  negative.t = '2026-12-09T12:41:05+08:00';
  scenarios.sensorOf(negative, 'seat_b').kw = -5;
  const withNegative = contract.kwh([zoneState(), negative]);
  assert.ok(Number.isFinite(withNegative.lancar));
});

test('calculateSavings remains available and unchanged alongside kwh', () => {
  assert.equal(typeof savings.calculateSavings, 'function');
  assert.equal(typeof engine.plan, 'function');
  const config = require('../src/energy/config.js').createConfig();
  const evaluation = engine.evaluatePayload(zoneState(), { config });
  const result = savings.calculateSavings(zoneState(), evaluation, { config });
  assert.equal(typeof result.totals.estimatedCostRm, 'number');
  assert.equal(typeof result.totals.estimatedCo2Kg, 'number');
});

test('energy/energy.js works as a plain browser script with window.LancarEnergy', () => {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  [
    'src/energy/config.js',
    'src/energy/engine.js',
    'src/energy/savings.js',
    'energy/energy.js'
  ].forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(base, file), 'utf8'), sandbox, { filename: file });
  });

  assert.equal(typeof sandbox.window.LancarEnergy.plan, 'function');
  assert.equal(typeof sandbox.window.LancarEnergy.kwh, 'function');
  const actions = sandbox.window.LancarEnergy.plan(JSON.parse(JSON.stringify(zoneState())), null);
  assert.equal(actions.length, 4);
  actions.forEach((item) => {
    assert.ok(['close', 'eco', 'reopen'].includes(item.action));
    assert.equal(typeof item.setpoint_c, 'number');
  });
  const empty = sandbox.window.LancarEnergy.kwh([]);
  assert.equal(empty.baseline, 0);
  assert.equal(empty.lancar, 0);
  assert.deepEqual(Object.keys(empty).sort(), ['baseline', 'lancar']);
});

test('partial sensor with missing CO2 withholds eco and close', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 35;
  delete scenarios.sensorOf(state, 'seat_b').co2_ppm;
  const seatB = contract.plan(state, null).find((item) => item.zone === 'seat_b');
  assert.equal(seatB.action, 'reopen');
  assert.match(seatB.reason, /CO2 \(co2_ppm\)/);
  assert.match(seatB.reason, /unavailable/);
  assert.match(seatB.reason, /Eco and close are withheld/);
});

test('partial sensor with missing temperature uses safe reopen and names the field', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 12;
  delete scenarios.sensorOf(state, 'seat_b').temp_c;
  const seatB = contract.plan(state, null).find((item) => item.zone === 'seat_b');
  assert.equal(seatB.action, 'reopen');
  assert.match(seatB.reason, /temperature \(temp_c\)/);
  assert.doesNotMatch(seatB.reason, /Recommend eco mode/);
});

test('valid elevated CO2 with missing temperature keeps the ventilation flag visible', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 35;
  scenarios.sensorOf(state, 'seat_b').co2_ppm = 1250;
  delete scenarios.sensorOf(state, 'seat_b').temp_c;
  const seatB = contract.plan(state, null).find((item) => item.zone === 'seat_b');
  assert.equal(seatB.action, 'reopen');
  assert.match(seatB.reason, /CO2 is elevated at 1250 ppm/);
  assert.match(seatB.reason, /ventilation remains required/);
});

test('zone-keyed forecast objects wrapped under forecast and zones are applied', () => {
  const wrapped = [
    { forecast: { seat_b: { minutes_until_rush: 20, predicted_demand: 'high' } } },
    { zones: { seat_b: { minutes_until_rush: 20, predicted_demand: 'high' } } },
    { forecast: [{ zone: 'seat_b', minutes_until_rush: 20, predicted_demand: 'high' }] },
    { zones: [{ zone: 'seat_b', minutes_until_rush: 20, predicted_demand: 'high' }] }
  ];
  wrapped.forEach((input) => {
    const state = zoneState();
    scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 12;
    const seatB = contract.plan(state, input).find((item) => item.zone === 'seat_b');
    assert.equal(seatB.action, 'reopen');
    assert.match(seatB.reason, /20 minutes/);
  });
});

test('close reason explains AC shutdown and contract-only setpoint', () => {
  const state = zoneState();
  scenarios.zoneOf(state, 'seat_b').empty_duration_minutes = 35;
  const seatB = contract.plan(state, null).find((item) => item.zone === 'seat_b');
  assert.equal(seatB.action, 'close');
  assert.equal(typeof seatB.setpoint_c, 'number');
  assert.match(seatB.reason, /switches the zone's AC off/);
  assert.match(seatB.reason, /not a temperature to set/);
});

test('kwh merges duplicate zone records instead of discarding valid readings', () => {
  const first = zoneState();
  first.t = '2026-12-09T12:31:05+08:00';
  first.sensors = [
    { zone: 'seat_b', kw_baseline: 1.6, kw: null },
    { zone: 'seat_b', kw_baseline: null, kw: 1.6 }
  ];
  const second = zoneState();
  second.t = '2026-12-09T12:41:05+08:00';
  scenarios.sensorOf(second, 'seat_b').kw = 0.8;

  const result = contract.kwh([first, second]);
  assert.ok(Math.abs(result.baseline - 1.6 / 6) < 1e-9);
  assert.ok(Math.abs(result.lancar - 0.2) < 1e-9);
});

test('kwh never sums conflicting duplicate readings for the same zone', () => {
  const first = zoneState();
  first.t = '2026-12-09T12:31:05+08:00';
  first.sensors = [
    { zone: 'seat_b', kw_baseline: 1.6, kw: 1.0 },
    { zone: 'seat_b', kw_baseline: 9, kw: 5 }
  ];
  const second = zoneState();
  second.t = '2026-12-09T12:41:05+08:00';
  scenarios.sensorOf(second, 'seat_b').kw = 1.0;
  scenarios.sensorOf(second, 'seat_b').kw_baseline = 1.6;

  const result = contract.kwh([first, second]);
  assert.ok(Math.abs(result.baseline - 1.6 / 6) < 1e-9);
  assert.ok(Math.abs(result.lancar - 1.0 / 6) < 1e-9);
});
