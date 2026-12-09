/*
 * Lancar Energy Optimisation V1 - deterministic rule engine.
 *
 * IMPORTANT: this is a transparent, rule-based decision engine. It is not a
 * trained machine-learning model and must not be presented as one.
 *
 * Works in Node.js (require) and the browser (globalThis.LancarEnergyEngine).
 */
(function (root) {
  'use strict';

  var configApi = (typeof module !== 'undefined' && module.exports)
    ? require('./config.js')
    : root.LancarEnergyConfig;
  var ACTION_META = configApi.ACTION_META;

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function field(source, name) {
    if (!isObject(source)) return undefined;
    if (source[name] !== undefined) return source[name];
    if (isObject(source.energy) && source.energy[name] !== undefined) {
      return source.energy[name];
    }
    return undefined;
  }

  function findSensor(payload, zoneId) {
    var sensors = payload && Array.isArray(payload.sensors) ? payload.sensors : [];
    // Match by zone id, never by array position.
    return sensors.find(function (sensor) {
      return isObject(sensor) && sensor.zone === zoneId;
    }) || null;
  }

  function findForecast(payload, zoneId) {
    var forecasts = payload && Array.isArray(payload.forecast) ? payload.forecast : [];
    var shared = forecasts.find(function (item) {
      return isObject(item) && item.zone === zoneId;
    });
    if (shared) return shared;
    var zones = payload && Array.isArray(payload.zones) ? payload.zones : [];
    var zone = zones.find(function (item) {
      return isObject(item) && item.id === zoneId;
    });
    if (isObject(zone) && isObject(zone.forecast)) return zone.forecast;
    return null;
  }

  function normaliseDemand(value) {
    if (value === undefined || value === null || value === '') {
      return { level: 'unknown', score: null, available: false };
    }
    if (typeof value === 'string') {
      var text = value.trim().toLowerCase();
      if (text === 'high' || text === 'rush' || text === 'peak') {
        return { level: 'high', score: 1, available: true };
      }
      if (text === 'medium' || text === 'moderate') {
        return { level: 'medium', score: 0.5, available: true };
      }
      if (text === 'low' || text === 'none') {
        return { level: 'low', score: 0, available: true };
      }
      return { level: 'unknown', score: null, available: false };
    }
    if (isFiniteNumber(value)) {
      // Assumed 0..1 fraction, or 0..100 percentage of expected demand.
      var score = value > 1 ? value / 100 : value;
      score = Math.max(0, Math.min(1, score));
      var level = score >= 0.7 ? 'high' : (score >= 0.4 ? 'medium' : 'low');
      return { level: level, score: score, available: true };
    }
    return { level: 'unknown', score: null, available: false };
  }

  function recommendationForZone(payload, zone, options) {
    var config = (options && options.config) || configApi.createConfig();
    var rules = config.rules || {};
    var zoneId = zone && zone.id ? zone.id : 'unknown';
    var sensor = findSensor(payload, zoneId);
    var forecastInput = findForecast(payload, zoneId);

    var peopleRaw = field(zone, 'people');
    var occupants = isFiniteNumber(peopleRaw) ? peopleRaw : null;
    var occupancy = occupants === null ? 'unknown' : (occupants > 0 ? 'occupied' : 'empty');

    var acRaw = sensor && typeof sensor.ac === 'string' ? sensor.ac.toLowerCase() : null;
    var acStatus = acRaw === 'on' || acRaw === 'off' || acRaw === 'eco' ? acRaw : 'unknown';

    var sensorData = {
      available: !!sensor,
      tempC: sensor && isFiniteNumber(sensor.temp_c) ? sensor.temp_c : null,
      rh: sensor && isFiniteNumber(sensor.rh) ? sensor.rh : null,
      co2Ppm: sensor && isFiniteNumber(sensor.co2_ppm) ? sensor.co2_ppm : null,
      kw: sensor && isFiniteNumber(sensor.kw) ? sensor.kw : null,
      kwBaseline: sensor && isFiniteNumber(sensor.kw_baseline) ? sensor.kw_baseline : null,
      setpointC: sensor && isFiniteNumber(sensor.setpoint_c) ? sensor.setpoint_c : null
    };

    var emptyRaw = field(zone, 'empty_duration_minutes');
    var emptyMinutes = isFiniteNumber(emptyRaw) ? Math.max(0, emptyRaw) : null;

    var minutesRaw = field(forecastInput, 'minutes_until_rush');
    var minutesUntilRush = isFiniteNumber(minutesRaw) ? Math.max(0, minutesRaw) : null;
    var demand = normaliseDemand(field(forecastInput, 'predicted_demand'));
    var forecast = {
      available: minutesUntilRush !== null || demand.available,
      minutesUntilRush: minutesUntilRush,
      predictedDemand: demand.level,
      demandScore: demand.score
    };

    var action;
    var reason;
    var setpointC = null;
    var constraints = [];

    if (!sensor && occupancy === 'occupied') {
      // Occupancy is known even when the sensor is not. Keep normal operation,
      // but never fabricate temperature, CO2 or power readings.
      action = 'normal';
      reason = occupants + ' occupant' + (occupants === 1 ? '' : 's') +
        ' detected, but no sensor reading is available for ' + zoneId +
        '. Maintain normal AC operation; no sensor values have been invented.';
    } else if (!sensor) {
      action = 'hold_no_data';
      reason = 'No sensor reading is available for this zone (' + zoneId +
        '). No control change is recommended until a real reading arrives; no values have been invented.';
    } else {
      var co2High = sensorData.co2Ppm !== null &&
        sensorData.co2Ppm >= (rules.co2VentilationPpm || 1000);
      var comfortHot = sensorData.tempC !== null &&
        sensorData.tempC > (rules.comfortMaxC || 26);
      var highDemand = demand.level === 'high' ||
        (demand.score !== null && demand.score >= (rules.highDemandThreshold || 0.7));
      var rushSoon = minutesUntilRush !== null &&
        minutesUntilRush <= (rules.rushWindowMinutes || 30) && highDemand;

      var missingCritical = [];
      if (sensorData.co2Ppm === null) missingCritical.push('CO2 (co2_ppm)');
      if (sensorData.tempC === null) missingCritical.push('temperature (temp_c)');

      if (missingCritical.length > 0) {
        // A partial sensor is not sufficient evidence for an energy reduction.
        // 'normal' maps to the contract's safe 'reopen' action.
        action = 'normal';
        setpointC = sensorData.setpointC !== null
          ? sensorData.setpointC
          : (rules.normalSetpointC || 24);
        constraints.push('data-quality');
        reason = 'Critical environmental reading(s) unavailable: ' +
          missingCritical.join(', ') + '. Eco and close are withheld; keep the zone ' +
          'operating (reopen) until valid readings are available.';
        if (co2High) {
          constraints.push('ventilation');
          reason += ' CO2 is elevated at ' + sensorData.co2Ppm +
            ' ppm, so ventilation remains required.';
        }
      } else if (co2High) {
        action = 'ventilation_required';
        setpointC = sensorData.setpointC !== null
          ? sensorData.setpointC
          : (rules.normalSetpointC || 24);
        constraints.push('ventilation');
        reason = 'CO2 is ' + sensorData.co2Ppm + ' ppm, at or above the ' +
          (rules.co2VentilationPpm || 1000) + ' ppm ventilation threshold. ' +
          'Indoor air quality takes priority over energy saving' +
          (emptyMinutes !== null && emptyMinutes >= (rules.shutdownVacancyMinMinutes || 30)
            ? ', so the shutdown recommendation is held back.'
            : '; ventilation must be addressed first.');
      } else if (comfortHot && acStatus !== 'off') {
        action = 'normal';
        setpointC = sensorData.setpointC !== null
          ? sensorData.setpointC
          : (rules.normalSetpointC || 24);
        constraints.push('comfort');
        reason = 'Measured temperature is ' + sensorData.tempC + ' C, above the ' +
          (rules.comfortMaxC || 26) + ' C comfort ceiling. Comfort takes priority, so ' +
          'normal AC operation is maintained instead of an energy-saving action.';
      } else if (rushSoon) {
        action = 'prepare_zone';
        setpointC = rules.prepareSetpointC || 23;
        constraints.push('forecast');
        reason = 'Forecast indicates ' + demand.level + ' demand in ' + minutesUntilRush +
          ' minutes (within the ' + (rules.rushWindowMinutes || 30) +
          ' minute preparation window). Pre-cool the zone before visitors arrive.';
      } else if (occupancy === 'occupied') {
        action = 'normal';
        setpointC = sensorData.setpointC !== null
          ? sensorData.setpointC
          : (rules.normalSetpointC || 24);
        reason = occupants + ' occupant' + (occupants === 1 ? '' : 's') +
          ' currently detected. Maintain normal AC operation' +
          (acStatus === 'off' ? '; AC is currently off and no switch-on is simulated.' : '.');
      } else if (rules.demoNeverOff && occupancy === 'empty' && emptyMinutes !== null &&
        emptyMinutes >= (rules.shutdownVacancyMinMinutes || 30)) {
        // Demo setting: the AC is never switched off; the zone stays on eco.
        action = 'eco';
        setpointC = rules.ecoSetpointC || 26;
        reason = 'Zone has been empty for ' + emptyMinutes + ' minutes. Demo setting: ' +
          'the zone stays on eco at ' + (rules.ecoSetpointC || 26) + ' C; the AC is never switched off.';
      } else if (occupancy === 'empty' && emptyMinutes !== null &&
        emptyMinutes >= (rules.shutdownVacancyMinMinutes || 30)) {
        action = 'shutdown';
        constraints.push('ventilation-check', 'comfort-check');
        reason = 'Zone has been empty for ' + emptyMinutes + ' minutes (threshold ' +
          (rules.shutdownVacancyMinMinutes || 30) + ' minutes). AC shutdown recommended, ' +
          'subject to ventilation and comfort checks; manager approval required.';
      } else if (occupancy === 'empty' && emptyMinutes !== null &&
        emptyMinutes >= (rules.ecoVacancyMinMinutes || 10)) {
        action = 'eco';
        setpointC = rules.ecoSetpointC || 26;
        reason = 'Zone has been empty for ' + emptyMinutes + ' minutes (eco window ' +
          (rules.ecoVacancyMinMinutes || 10) + '-' +
          ((rules.shutdownVacancyMinMinutes || 30) - 1) +
          ' minutes). Recommend eco mode' +
          (rules.demoNeverOff ? '.' : ' rather than a full shutdown.');
      } else if (occupancy === 'empty') {
        action = 'normal';
        setpointC = sensorData.setpointC !== null
          ? sensorData.setpointC
          : (rules.normalSetpointC || 24);
        reason = emptyMinutes === null
          ? 'Zone currently shows 0 occupants but no empty-duration input was provided. ' +
            'Vacancy was not assumed to be zero; normal operation is retained.'
          : 'Zone has been empty for only ' + emptyMinutes + ' minutes, below the ' +
            (rules.ecoVacancyMinMinutes || 10) + ' minute eco threshold. Maintain normal operation.';
      } else {
        action = 'normal';
        setpointC = sensorData.setpointC !== null
          ? sensorData.setpointC
          : (rules.normalSetpointC || 24);
        reason = 'Occupancy count is unavailable. No energy-saving action is inferred ' +
          'from missing data; maintain normal operation.';
      }
    }

    var meta = ACTION_META[action] || ACTION_META.normal;
    var recommendation = {
      zoneId: zoneId,
      zoneName: configApi.ZONE_LABELS[zoneId] || zoneId,
      occupants: occupants,
      occupancy: occupancy,
      acStatus: acStatus,
      sensor: sensorData,
      emptyDurationMinutes: emptyMinutes,
      forecast: forecast,
      action: action,
      label: meta.label,
      tone: meta.tone,
      priority: meta.priority,
      setpointC: setpointC,
      reason: reason,
      constraints: constraints,
      requiresManualApproval: meta.requiresManualApproval,
      effectiveAction: action,
      effectiveLabel: meta.label,
      override: null
    };
    return recommendation;
  }

  function evaluatePayload(payload, options) {
    var zones = payload && Array.isArray(payload.zones) ? payload.zones : [];
    var recommendations = zones.map(function (zone) {
      return recommendationForZone(payload, zone, options);
    });
    return {
      t: payload && payload.t ? payload.t : null,
      outlet: payload && payload.outlet ? payload.outlet : null,
      source: payload && payload.source ? payload.source : null,
      recommendations: recommendations,
      byZone: recommendations.reduce(function (acc, item) {
        acc[item.zoneId] = item;
        return acc;
      }, {})
    };
  }

  /*
   * Manual override is simulated only. It never contacts HVAC equipment.
   * override shape: { [zoneId]: { status: 'approved' | 'dismissed' | 'normal' } }
   */
  function applyOverrides(evaluation, overrides) {
    (evaluation.recommendations || []).forEach(function (recommendation) {
      var state = overrides && overrides[recommendation.zoneId];
      var status = state && state.status;
      recommendation.override = null;
      recommendation.effectiveAction = recommendation.action;
      recommendation.effectiveLabel = recommendation.label;

      if (status === 'approved') {
        recommendation.override = 'approved';
        recommendation.effectiveLabel = recommendation.label + ' - approved (simulated)';
        recommendation.reason += ' Manager approved this recommendation; applied in the simulation only.';
      } else if (status === 'dismissed') {
        recommendation.override = 'dismissed';
        recommendation.effectiveAction = recommendation.acStatus === 'off' ? 'off' : 'normal';
        recommendation.effectiveLabel = (ACTION_META[recommendation.effectiveAction] || ACTION_META.normal).label;
        recommendation.reason += ' Manager dismissed the recommendation; AC state was left unchanged in the simulation.';
      } else if (status === 'normal') {
        recommendation.override = 'normal';
        recommendation.effectiveAction = 'normal';
        recommendation.effectiveLabel = ACTION_META.normal.label + ' - restored (simulated)';
        recommendation.reason += ' Manager restored normal operation; the recommendation was not applied.';
      }
    });
    return evaluation;
  }

  function firstDefined(source, names) {
    for (var i = 0; i < names.length; i += 1) {
      if (source[names[i]] !== undefined && source[names[i]] !== null) return source[names[i]];
    }
    return undefined;
  }

  function copyZoneStates(zoneStates) {
    if (Array.isArray(zoneStates)) {
      return { zones: zoneStates.slice(), sensors: [] };
    }
    if (!isObject(zoneStates)) return { zones: [], sensors: [] };
    return {
      t: zoneStates.t,
      outlet: zoneStates.outlet,
      source: zoneStates.source,
      zones: Array.isArray(zoneStates.zones) ? zoneStates.zones.slice() : [],
      sensors: Array.isArray(zoneStates.sensors) ? zoneStates.sensors.slice() : [],
      overrides: zoneStates.overrides || zoneStates.manager_overrides || null
    };
  }

  function addForecastEntry(payload, entry) {
    if (!isObject(entry)) return;
    var zone = firstDefined(entry, ['zone', 'zone_id', 'id']);
    var minutes = firstDefined(entry, [
      'minutes_until_rush', 'minutes_to_rush', 'rush_in_min',
      'eta_minutes', 't_until_rush', 'minutes'
    ]);
    var demand = firstDefined(entry, [
      'predicted_demand', 'demand', 'level', 'demand_level'
    ]);
    var rush = firstDefined(entry, ['rush']);
    if (rush !== undefined && demand === undefined) {
      demand = rush === true ? 'high' : (rush === false ? 'low' : undefined);
    }
    if (zone === undefined || (minutes === undefined && demand === undefined)) return;
    if (!Array.isArray(payload.forecast)) payload.forecast = [];
    payload.forecast.push({
      zone: zone,
      minutes_until_rush: isFiniteNumber(minutes) ? Math.max(0, minutes) : null,
      predicted_demand: typeof demand === 'string' ? demand.toLowerCase() : demand
    });
  }

  /*
   * Forecast is optional and deliberately loose. It may be an array of
   * per-zone records, a zone-keyed object, or an object wrapping either shape.
   * Common field aliases are accepted so a future forecast service can be
   * attached without changing the decision rules. Missing forecast means
   * "unknown demand", never "no rush".
   */
  function applyForecast(payload, forecast) {
    if (forecast === undefined || forecast === null) return payload;
    if (Array.isArray(forecast)) {
      forecast.forEach(function (entry) { addForecastEntry(payload, entry); });
      return payload;
    }
    if (isObject(forecast)) {
      var handledWrapper = false;
      if (forecast.forecast !== undefined &&
          (Array.isArray(forecast.forecast) || isObject(forecast.forecast))) {
        applyForecast(payload, forecast.forecast);
        handledWrapper = true;
      }
      if (forecast.zones !== undefined &&
          (Array.isArray(forecast.zones) || isObject(forecast.zones))) {
        applyForecast(payload, forecast.zones);
        handledWrapper = true;
      }
      if (handledWrapper) return payload;
      Object.keys(forecast).forEach(function (zoneId) {
        var value = isObject(forecast[zoneId]) ? forecast[zoneId] : {};
        addForecastEntry(payload, {
          zone: zoneId,
          minutes_until_rush: firstDefined(value, [
            'minutes_until_rush', 'minutes_to_rush', 'rush_in_min',
            'eta_minutes', 't_until_rush', 'minutes'
          ]),
          predicted_demand: firstDefined(value, [
            'predicted_demand', 'demand', 'level', 'demand_level'
          ]),
          rush: value.rush
        });
      });
    }
    return payload;
  }

  /*
   * Contract action vocabulary is deliberately limited to close/eco/reopen.
   * Internal rule outcomes are mapped at the boundary; the dashboard keeps
   * its own V1 labels.
   *
   * shutdown / AC already off -> close
   * eco vacancy               -> eco
   * everything else (including ventilation flags, holds and preparation)
   *                           -> reopen, i.e. keep the zone operating
   */
  function contractMode(effectiveAction) {
    if (effectiveAction === 'shutdown' || effectiveAction === 'off') return 'close';
    if (effectiveAction === 'eco') return 'eco';
    return 'reopen';
  }

  function contractSetpoint(recommendation, mode, config) {
    var rules = config.rules || {};
    if (mode === 'eco') return rules.ecoSetpointC || 26;
    var sensorSetpoint = recommendation.sensor && recommendation.sensor.setpointC;
    if (isFiniteNumber(sensorSetpoint)) return sensorSetpoint;
    return rules.normalSetpointC || 24;
  }

  /*
   * Contract entry point.
   * plan(zoneStates, forecast) -> [{ zone, action, setpoint_c, reason }]
   * Optional third argument: { config, overrides }.
   */
  function plan(zoneStates, forecast, options) {
    var opts = options || {};
    var payload = copyZoneStates(zoneStates);
    applyForecast(payload, forecast);
    var config = opts.config || configApi.createConfig();
    var overrides = opts.overrides || payload.overrides || null;
    var evaluation = evaluatePayload(payload, { config: config });
    if (overrides) applyOverrides(evaluation, overrides);
    return evaluation.recommendations.map(function (recommendation) {
      var mode = contractMode(recommendation.effectiveAction);
      var reason = recommendation.reason;
      if (mode === 'close') {
        reason += " 'close' switches the zone's AC off; the numeric setpoint_c is " +
          'retained only for contract compatibility and is not a temperature to set.';
      }
      return {
        zone: recommendation.zoneId,
        action: mode,
        setpoint_c: contractSetpoint(recommendation, mode, config),
        reason: reason
      };
    });
  }

  var api = {
    plan: plan,
    evaluatePayload: evaluatePayload,
    evaluateZone: recommendationForZone,
    applyOverrides: applyOverrides,
    applyForecast: applyForecast,
    findSensor: findSensor,
    normaliseDemand: normaliseDemand,
    isFiniteNumber: isFiniteNumber
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.LancarEnergyEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
