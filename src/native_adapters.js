// src/native_adapters.js
// Native adapter wrappers for various LLM harnesses (DeepSeek, Hermes, OpenWebUI, etc.).
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

function withSafetyCheck(fn) {
  return function(...args) {
    const safeArgs = args.map((arg) => {
      if (typeof arg === 'string') {
        // Sanitize path to prevent traversal outside allowed directories
        return arg.replace(/[^a-z0-9\/]/gi, '').replace(/^\/+/, '').replace(/\/+$/, '');
      }
      return arg;
    });
    return fn.apply(this, safeArgs);
  };
}

function listInstalledApps() {
  const dir = path.join(DATA_DIR, 'applications');
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch (e) { return []; }
}

function loadApp(name) {
  // Validate app name to prevent path traversal
  const safeName = String(name).trim().replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!safeName) throw new Error('invalid app name');
  const p = path.join(dir, safeName + '.json');
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

function status() {
  return {
    inProcessModel: { available: false, reason: 'in-process model runtime is not loaded' },
    windowsRPA: { available: false, reason: 'Windows RPA adapter is not available on this platform' },
    platform: process.platform,
  };
}

module.exports = { withSafetyCheck, listInstalledApps, loadApp, status };