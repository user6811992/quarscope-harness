#!/usr/bin/env node
// scripts/eval_tools.js
// Score tool selection and argument quality through the harness API.
// Usage: node scripts/eval_tools.js --set evals/tools.json [--port 3000]
const fs = require('fs');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

(async () => {
  const setPath = arg('set', 'evals/tools.json');
  const port = parseInt(arg('port', '3000'), 10);
  const only = arg('only', '');
  const set = JSON.parse(fs.readFileSync(setPath, 'utf8'));
  let pass = 0;
  let total = 0;

  for (const c of set.cases) {
    if (only && c.id !== only) continue;
    total += 1;
    const sid = 'evaltool_' + c.id + '_' + Date.now();
    let toolLog = [];
    let error = null;
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: c.prompt, stream: false, sessionId: sid }),
      });
      const j = await r.json();
      toolLog = j.toolLog || [];
    } catch (e) { error = String((e && e.message) || e); }

    const hit = toolLog.find((t) => t.name === c.tool);
    let ok = !!hit && hit.ok !== false && !error;
    let detail = '';
    if (ok && c.arg) {
      for (const [key, accepted] of Object.entries(c.arg)) {
        const v = hit.args && hit.args[key];
        if (!accepted.includes(v)) { ok = false; detail = ' expected ' + key + '=' + JSON.stringify(accepted) + ' got ' + JSON.stringify(v); }
      }
    }
    if (!ok && hit) detail = ' ok=' + String(hit.ok) + detail;
    if (ok) pass += 1;
    const shown = hit ? hit.name + ' ' + JSON.stringify(hit.args || {}) : (error ? 'ERROR ' + error : 'no call');
    console.log((ok ? 'PASS' : 'FAIL') + ' ' + c.id + ' | ' + shown + detail);
  }

  console.log('\nscore: ' + pass + '/' + total);
  process.exit(pass === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
