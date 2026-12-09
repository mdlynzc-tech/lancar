/*
 * Lancar Energy Optimisation V1 - configuration and shared action metadata.
 *
 * This module is intentionally dependency-free and works in both Node.js
 * (require) and the browser (globalThis.LancarEnergyConfig).
 */
(function (root) {
  'use strict';

  var defaultConfig = {
    rules: {
      ecoVacancyMinMinutes: 10,
      // Demo page only: when true, a zone never goes past eco (no shutdown).
      demoNeverOff: false,
      shutdownVacancyMinMinutes: 30,
      rushWindowMinutes: 30,
      highDemandThreshold: 0.7,
      co2VentilationPpm: 1000,
      comfortMaxC: 26,
      normalSetpointC: 24,
      ecoSetpointC: 26,
      prepareSetpointC: 23
    },
    savings: {
      // Illustrative defaults only. Replace with contracted values before use.
      tariffRmPerKwh: 0.28,
      gridEmissionKgPerKwh: 0.55,
      assumedDurationHours: 1,
      // Fraction of the reference power still drawn after an action.
      actionPowerFactor: {
        normal: 1,
        eco: 0.7,
        prepare_zone: 1,
        shutdown: 0,
        ventilation_required: 1,
        hold_no_data: 1
      }
    }
  };

  var ACTION_META = {
    normal: {
      label: 'Normal mode',
      tone: 'good',
      priority: 'info',
      requiresManualApproval: false,
      short: 'Normal'
    },
    eco: {
      label: 'Eco mode',
      tone: 'info',
      priority: 'info',
      requiresManualApproval: false,
      short: 'Eco'
    },
    prepare_zone: {
      label: 'Prepare zone',
      tone: 'warn',
      priority: 'attention',
      requiresManualApproval: true,
      short: 'Prepare'
    },
    shutdown: {
      label: 'Shutdown recommended',
      tone: 'danger',
      priority: 'attention',
      requiresManualApproval: true,
      short: 'Shutdown'
    },
    ventilation_required: {
      label: 'Ventilation required',
      tone: 'alert',
      priority: 'urgent',
      requiresManualApproval: true,
      short: 'Ventilate'
    },
    hold_no_data: {
      label: 'No data - hold',
      tone: 'muted',
      priority: 'info',
      requiresManualApproval: false,
      short: 'Hold'
    },
    off: {
      label: 'AC off (unchanged)',
      tone: 'muted',
      priority: 'info',
      requiresManualApproval: false,
      short: 'Off'
    }
  };

  var ZONE_LABELS = {
    queue: 'Queue area',
    pickup: 'Pickup counter',
    seat_a: 'Seating zone A',
    seat_b: 'Seating zone B'
  };

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function deepMerge(base, overrides) {
    var result = {};
    Object.keys(base || {}).forEach(function (key) {
      result[key] = isPlainObject(base[key]) ? deepMerge(base[key], {}) : base[key];
    });
    Object.keys(overrides || {}).forEach(function (key) {
      if (isPlainObject(overrides[key]) && isPlainObject(result[key])) {
        result[key] = deepMerge(result[key], overrides[key]);
      } else {
        result[key] = overrides[key];
      }
    });
    return result;
  }

  function createConfig(overrides) {
    return deepMerge(defaultConfig, overrides || {});
  }

  var api = {
    defaultConfig: defaultConfig,
    ACTION_META: ACTION_META,
    ZONE_LABELS: ZONE_LABELS,
    createConfig: createConfig
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.LancarEnergyConfig = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
