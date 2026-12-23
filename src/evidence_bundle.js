// src/evidence_bundle.js
// Per-run evidence bundles: collect ledger/verification/diffs into one auditable artifact (yatra pattern).
const fs = require('fs');
const path = require('path');
const security = require('./core/security');
const { DATA_DIR } = require('./core/config');
const ledger = require('./ledger');
const verifier = require('./verifier');

// runIds become file names: no separators, drive letters or `..`.
const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function bundle(runId, run) {
  run = run || {};
  const id = String(runId == null ? '' : runId);
  if (!RUN_ID_RE.test(id)) return { ok: false, runId: id, error: 'invalid runId' };
  const v = verifier.verify(run.final || '', run.toolLog || []);
  const artifacts = {
    runId: id, created: new Date().toISOString(),
    final: String(run.final || '').slice(0, 2000),
    verification: v,
    toolLog: (run.toolLog || []).map((t) => ({ name: t.name, args: t.args, preview: String(t.resultPreview || '').slice(0, 200) })),
    ledger: ledger.list().slice(-50).map((e) => ({ seq: e.seq, event: e.event })),
  };
  const base = path.join(DATA_DIR, 'evidence');
  fs.mkdirSync(base, { recursive: true });
  const p = path.join(base, id + '.json');
  try { security.writeFileInside(p, [base], JSON.stringify(artifacts, null, 2), 'utf8'); } catch (e) { return { ok: false, runId: id, error: String(e.message || e) }; }
  return { runId: id, path: p, verified: v.verified };
}

module.exports = { bundle };
