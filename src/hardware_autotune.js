// src/hardware_autotune.js
// Hardware-aware optimization: derive concrete backend/context/tool settings
// from the detected profile. Local-only; apply() only writes a snapshot file.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');
const hardware = require('./hardware');
const profile = require('./hardware_profile');

const SETTINGS = () => path.join(DATA_DIR, 'autotune.json');

function tune(hw) {
  const detected = hardware.detect();
  const effective = Object.assign({}, detected, hw || {});
  const rec = hardware.recommend(effective);
  const p = profile.resolve(rec.model || '');
  return {
    profile: p.name,
    detected,
    settings: {
      backendType: String(rec.engine || '').replace(/\s*\(.*\)$/, ''),
      context: rec.context || (p.llama && p.llama.context) || 8192,
      engine: rec.engine,
      toolBudget: p.toolBudget,
      maxHistory: p.maxHistory,
      progressiveTools: p.progressiveTools,
      llama: p.llama || null,
    },
    note: rec.note,
  };
}

function apply(hw, opts) {
  opts = opts || {};
  const t = tune(hw);
  if (opts.dryRun) return Object.assign({ ok: true, dryRun: true }, t);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS(), JSON.stringify(t, null, 2));
    return Object.assign({ ok: true, path: SETTINGS() }, t);
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function load() {
  if (!fs.existsSync(SETTINGS())) return null;
  try { return JSON.parse(fs.readFileSync(SETTINGS(), 'utf8')); }
  catch (e) { return null; }
}

function tools() {
  return [
    { name: 'hardware_autotune', description: 'Compute hardware-tuned backend/context/tool settings (dry run by default).', inputSchema: { type: 'object', properties: { dryRun: { type: 'boolean' } } } },
  ];
}

function dispatch(name, args) {
  args = args || {};
  if (name === 'hardware_autotune') return apply(args.hw, args);
  throw new Error('unknown hardware_autotune tool: ' + name);
}

module.exports = { tune, apply, load, tools, dispatch };
