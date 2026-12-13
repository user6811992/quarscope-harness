#!/usr/bin/env node
// scripts/eval.js
// Score the local model against a fixed fact set using the collected context.
// Usage: node scripts/eval.js --set evals/harness.json --context digest.md --context PROTOCOL.md
const fs = require('fs');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
function allArgs(name) {
  const out = [];
  for (let i = 0; i < process.argv.length; i++) {
    if (process.argv[i] === '--' + name && process.argv[i + 1]) out.push(process.argv[i + 1]);
  }
  return out;
}

(async () => {
  const setPath = arg('set', 'evals/harness.json');
  const ctxPaths = allArgs('context');
  const model = arg('model', 'qwen4');
  const port = parseInt(arg('port', '8080'), 10);
  if (!ctxPaths.length) { console.error('need at least one --context <file>'); process.exit(2); }

  const set = JSON.parse(fs.readFileSync(setPath, 'utf8'));
  const context = ctxPaths.map((p) => fs.readFileSync(p, 'utf8')).join('\n\n');
  let pass = 0;

  for (const c of set.cases) {
    const body = {
      model,
      messages: [
        { role: 'system', content: 'Answer the question using only the provided context. Reply in one short sentence.' },
        { role: 'user', content: 'CONTEXT:\n' + context + '\n\nQUESTION: ' + c.question },
      ],
      max_tokens: 300,
      stream: false,
    };
    let text = '';
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const j = await r.json();
      text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    } catch (e) {
      text = 'ERROR ' + String((e && e.message) || e);
    }
    const ok = c.must.every((group) => group.some((s) => text.toLowerCase().includes(String(s).toLowerCase())));
    if (ok) pass += 1;
    console.log((ok ? 'PASS' : 'FAIL') + ' ' + c.id + ' | ' + text.replace(/\s+/g, ' ').slice(0, 140));
  }

  console.log('\nscore: ' + pass + '/' + set.cases.length);
  process.exit(pass === set.cases.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
