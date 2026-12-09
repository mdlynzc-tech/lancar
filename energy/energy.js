/*
 * Lancar energy contract compatibility layer.
 *
 * Plain browser JavaScript: no build step, no module imports.
 * Exposes window.LancarEnergy = { plan, kwh }.
 *
 * The implementations live in src/energy/engine.js (plan) and
 * src/energy/savings.js (kwh). In the browser those scripts are loaded before
 * this file by index.html; in Node the functions fall back to require().
 */
(function (root) {
  'use strict';

  function engineApi() {
    if (root.LancarEnergyEngine) return root.LancarEnergyEngine;
    if (typeof require === 'function') return require('../src/energy/engine.js');
    throw new Error('LancarEnergy: energy engine is not loaded');
  }

  function savingsApi() {
    if (root.LancarEnergySavings) return root.LancarEnergySavings;
    if (typeof require === 'function') return require('../src/energy/savings.js');
    throw new Error('LancarEnergy: savings module is not loaded');
  }

  function plan(zoneStates, forecast, options) {
    return engineApi().plan(zoneStates, forecast, options);
  }

  function kwh(log) {
    return savingsApi().kwh(log);
  }

  var api = { plan: plan, kwh: kwh };

  root.LancarEnergy = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
