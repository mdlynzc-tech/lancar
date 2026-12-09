/*
 * Lancar Energy Optimisation V1 - estimated savings calculator.
 *
 * All outputs are ESTIMATES from simulated inputs. They are NOT measured or
 * realised savings, and are never implied to have occurred just because a
 * recommendation was produced.
 *
 * Energy saved (kWh)      = power reduction (kW) x duration (hours)
 * Cost saving (RM)        = energy saved (kWh) x tariff (RM/kWh)
 * CO2 reduction (kg)      = energy saved (kWh) x grid factor (kg CO2/kWh)
 */
(function (root) {
  'use strict';

  var configApi = (typeof module !== 'undefined' && module.exports)
    ? require('./config.js')
    : root.LancarEnergyConfig;

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function createLedger() {
    return new Set();
  }

  function calculateSavings(payload, evaluation, options) {
    var opts = options || {};
    var config = opts.config || configApi.createConfig();
    var savingsConfig = config.savings || {};
    var ledger = opts.seen || createLedger();
    var durationHours = isFiniteNumber(savingsConfig.assumedDurationHours)
      ? Math.max(0, savingsConfig.assumedDurationHours)
      : 0;
    var tariff = isFiniteNumber(savingsConfig.tariffRmPerKwh)
      ? Math.max(0, savingsConfig.tariffRmPerKwh)
      : 0;
    var emission = isFiniteNumber(savingsConfig.gridEmissionKgPerKwh)
      ? Math.max(0, savingsConfig.gridEmissionKgPerKwh)
      : 0;
    var factors = savingsConfig.actionPowerFactor || {};
    var outlet = payload && payload.outlet ? payload.outlet : 'unknown-outlet';

    var totals = {
      currentKw: 0,
      estimatedKwh: 0,
      estimatedCostRm: 0,
      estimatedCo2Kg: 0,
      zonesWithEstimate: 0,
      skippedZones: 0
    };

    var items = (evaluation && evaluation.recommendations || []).map(function (recommendation) {
      var sensor = recommendation.sensor || {};
      var kw = sensor.kw;
      var baseline = sensor.kwBaseline;
      var action = recommendation.effectiveAction || recommendation.action;
      var factor = factors[action];

      if (isFiniteNumber(kw) && kw > 0) {
        totals.currentKw += kw;
      }

      var result = {
        zoneId: recommendation.zoneId,
        zoneName: recommendation.zoneName,
        action: action,
        estimated: true,
        realised: false,
        countedNow: false,
        powerReductionKw: null,
        estimatedKwh: null,
        estimatedCostRm: null,
        estimatedCo2Kg: null,
        note: ''
      };

      var inputsAvailable = isFiniteNumber(kw) && kw > 0 &&
        isFiniteNumber(baseline) && baseline > 0 &&
        isFiniteNumber(factor) && durationHours > 0;

      if (!inputsAvailable) {
        var missing = [];
        if (!isFiniteNumber(kw) || kw <= 0) missing.push('kw');
        if (!isFiniteNumber(baseline) || baseline <= 0) missing.push('kw_baseline');
        if (!isFiniteNumber(factor)) missing.push('power factor for ' + action);
        if (durationHours <= 0) missing.push('duration assumption');
        result.note = 'No estimate: unavailable input(s) - ' + missing.join(', ') + '.';
        totals.skippedZones += 1;
        return result;
      }

      // Reference is the higher of measured and baseline power. It is an
      // assumption for the estimate, not a measured post-action value.
      var referenceKw = Math.max(kw, baseline);
      var powerReductionKw = Math.max(0, referenceKw - referenceKw * factor);
      // Timestamp is deliberately excluded: repeated sensor updates with the
      // same zone, action, power and assumptions must not stack up.
      var key = [outlet, recommendation.zoneId, action,
        referenceKw, durationHours, tariff, emission].join('|');

      result.powerReductionKw = powerReductionKw;
      result.note = factor >= 1
        ? 'No power reduction assumed for this action; estimate is zero.'
        : 'Estimated only: assumes ' + Math.round((1 - factor) * 100) +
          '% reduction from reference power for ' + durationHours + ' h.';

      if (ledger.has(key)) {
        result.note += ' Already counted for this snapshot; not added again.';
        return result;
      }

      ledger.add(key);
      var energyKwh = powerReductionKw * durationHours;
      result.countedNow = true;
      result.estimatedKwh = energyKwh;
      result.estimatedCostRm = energyKwh * tariff;
      result.estimatedCo2Kg = energyKwh * emission;

      totals.estimatedKwh += result.estimatedKwh;
      totals.estimatedCostRm += result.estimatedCostRm;
      totals.estimatedCo2Kg += result.estimatedCo2Kg;
      totals.zonesWithEstimate += 1;
      return result;
    });

    return {
      items: items,
      totals: totals,
      assumptions: {
        tariffRmPerKwh: tariff,
        gridEmissionKgPerKwh: emission,
        durationHours: durationHours,
        actionPowerFactor: factors,
        statement: 'Tariff and grid factor are configurable illustrative defaults. ' +
          'No saving is claimed as realised; values are simulated estimates only.'
      }
    };
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function usablePower(value) {
    return isFiniteNumber(value) && value >= 0;
  }

  /*
   * One snapshot is one zone-state-shaped record. Duplicate records for the
   * same zone are merged field by field: the first valid value for each of
   * kw_baseline and kw is kept. A later duplicate supplies a missing field,
   * but never overwrites or adds to a field already captured. This avoids both
   * discarding valid readings and double-counting the same zone.
   */
  function snapshotFromEntry(entry) {
    if (!isObject(entry)) return null;
    var timestamp = Date.parse(entry.t);
    if (!Number.isFinite(timestamp)) return null;

    var sensors = Array.isArray(entry.sensors)
      ? entry.sensors
      : ((entry.kw !== undefined || entry.kw_baseline !== undefined) ? [entry] : []);
    if (!sensors.length) return null;

    var byZone = Object.create(null);
    sensors.forEach(function (sensor, index) {
      if (!isObject(sensor)) return;
      var zone = sensor.zone === undefined ? '_' + index : sensor.zone;
      if (!byZone[zone]) byZone[zone] = { baseline: null, lancar: null };
      var merged = byZone[zone];
      if (merged.baseline === null && usablePower(sensor.kw_baseline)) {
        merged.baseline = sensor.kw_baseline;
      }
      if (merged.lancar === null && usablePower(sensor.kw)) {
        merged.lancar = sensor.kw;
      }
    });

    var baselineKw = 0;
    var lancarKw = 0;
    var baselineCount = 0;
    var lancarCount = 0;
    Object.keys(byZone).forEach(function (zone) {
      var merged = byZone[zone];
      if (merged.baseline !== null) {
        baselineKw += merged.baseline;
        baselineCount += 1;
      }
      if (merged.lancar !== null) {
        lancarKw += merged.lancar;
        lancarCount += 1;
      }
    });

    if (!baselineCount || !lancarCount) return null;
    return { t: timestamp, baselineKw: baselineKw, lancarKw: lancarKw };
  }

  /*
   * Contract entry point.
   * kwh(log) -> { baseline, lancar }
   * Integrates real kW readings with a trapezoidal rule over elapsed hours.
   * No power factors, tariffs or simulated assumptions are used here.
   */
  function kwh(log) {
    var result = { baseline: 0, lancar: 0 };
    if (!Array.isArray(log) || log.length < 2) return result;

    var snapshots = [];
    log.forEach(function (entry) {
      var snapshot = snapshotFromEntry(entry);
      if (snapshot) snapshots.push(snapshot);
    });

    for (var i = 1; i < snapshots.length; i += 1) {
      var previous = snapshots[i - 1];
      var current = snapshots[i];
      var hours = (current.t - previous.t) / 3600000;
      if (!Number.isFinite(hours) || hours <= 0) continue;
      result.baseline += ((previous.baselineKw + current.baselineKw) / 2) * hours;
      result.lancar += ((previous.lancarKw + current.lancarKw) / 2) * hours;
    }
    return result;
  }

  var api = {
    kwh: kwh,
    calculateSavings: calculateSavings,
    createLedger: createLedger
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.LancarEnergySavings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
