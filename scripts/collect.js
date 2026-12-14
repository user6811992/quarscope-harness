#!/usr/bin/env node
// scripts/collect.js
// Deterministic REA fact collection: fixed calls, no model, no drift.
// Usage: node scripts/collect.js --target "C:\path\sample.exe" [--name sample]
const fs = require('fs');
const path = require('path');
const mcp = require('../src/integrations/mcp');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

(async () => {
  const target = arg('target');
  if (!target) {
    console.error('usage: node scripts/collect.js --target <path> [--name <name>] [--out <dir>]');
    process.exit(1);
  }
  const name = arg('name', path.basename(target, path.extname(target)));
  const outRoot = arg('out', path.join(__dirname, '..', '..', 'investigations'));
  const dir = path.join(outRoot, name, 'raw');
  fs.mkdirSync(dir, { recursive: true });

  const clients = await mcp.connectAll();
  const rea = clients.find((c) => (c.config.name || '') === 'rea');
  if (!rea) { console.error('no REA server configured in data/mcp.json'); process.exit(1); }
  const call = (tool, args) => rea.client.callTool(tool, args);

  // Rizin first: once Ghidra is bound, an external rizin command is refused.
  const steps = [
    ['rizin-header', 'execute_rizin_command', { path: target, command: 'iI;ie;iS' }],
    ['open', 'open_binary', { path: target }],
    ['session', 'binary_session', {}],
    ['exports', 'inspect_native_exports', { path: target, detail: 'summary' }],
    ['hardening', 'inspect_binary_hardening', { path: target }],
  ];

  const index = [];
  const queue = steps.slice();
  while (queue.length) {
    const [label, tool, args] = queue.shift();
    const started = Date.now();
    try {
      const r = await call(tool, args);
      const text = r && r.content ? r.content.map((c) => c.text || '').join('') : JSON.stringify(r);
      fs.writeFileSync(path.join(dir, label + '.json'), text);
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (e) { /* keep raw */ }
      if (parsed && parsed.error) {
        const msg = String((parsed.error && parsed.error.message) || JSON.stringify(parsed.error));
        index.push({ label, tool, ok: false, ms: Date.now() - started, error: msg });
        console.log('fail', label, msg.slice(0, 160));
        continue;
      }
      index.push({ label, tool, ok: true, ms: Date.now() - started, evidence_id: parsed && parsed.evidence_id, bytes: text.length });
      console.log('ok  ', label, (parsed && parsed.evidence_id) || '', String(text.length) + 'B');
      // Pick the dependency probe and decompiler step that match the target.
      if (label === 'session') {
        let fmt = '';
        try { const o = JSON.parse(fs.readFileSync(path.join(dir, 'open.json'), 'utf8')); fmt = (o.result && o.result.format) || ''; } catch (e) {}
        let caps = [];
        try { const s = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')); caps = (s.result && s.result.capabilities) || []; } catch (e) {}
        const canDecompile = caps.some((c) => {
          const ops = [];
          for (const g of (c.groups || [])) for (const o of (g.operations || [])) ops.push(o);
          return (c.provider && c.provider.id) === 'ghidra' || ops.includes('procedure_pseudo_code');
        });
        if (fmt === 'pe') queue.unshift(['imports', 'inspect_pe_imports', { path: target, detail: 'summary' }]);
        else if (fmt === 'elf') queue.unshift(['imports', 'inspect_elf_dependencies', { path: target, detail: 'summary' }]);
        else console.log('skip imports: unsupported format', fmt || '(unknown)');
        if (canDecompile) {
          let entry = '';
          try {
            const rz = JSON.parse(fs.readFileSync(path.join(dir, 'rizin-header.json'), 'utf8'));
            const text = (rz.normalized_result && rz.normalized_result.stdout) || '';
            const m = String(text).match(/\n(0x[0-9a-f]+)\s+0x[0-9a-f]+\s+\S+\s+0x[0-9a-f]+\s+program/i);
            if (m) entry = m[1];
          } catch (e) {}
          if (entry) queue.unshift(['entry', 'procedure_pseudo_code', { procedure: entry, detail: 'summary' }]);
        } else {
          console.log('skip entry: provider cannot decompile; using rizin analysis');
          queue.unshift(['rizin-analysis', 'execute_rizin_command', {
            path: target, command: 'aaa; afl~?; afl', command_timeout_ms: 400000, max_output_bytes: 2000000,
          }]);
        }
      }
    } catch (e) {
      index.push({ label, tool, ok: false, ms: Date.now() - started, error: String((e && e.message) || e) });
      console.log('fail', label, String((e && e.message) || e));
    }
  }

  try {
    const evPath = path.join(dir, 'evidence.json');
    await call('export_evidence_bundle', { path: evPath, overwrite: true });
    index.push({ label: 'evidence', tool: 'export_evidence_bundle', ok: true, path: evPath });
    console.log('ok   evidence', evPath);
  } catch (e) {
    index.push({ label: 'evidence', tool: 'export_evidence_bundle', ok: false, error: String((e && e.message) || e) });
    console.log('fail evidence', String((e && e.message) || e));
  }

  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 2));

  // Compact digest for a single interpretation turn; the raw files stay authoritative.
  try {
    const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; } };
    const rz = read('rizin-header.json');
    const imp = read('imports.json');
    const exp = read('exports.json');
    const hard = read('hardening.json');
    const lines = [];
    lines.push('# ' + name + ' - collected facts', '');
    const sess = read('session.json');
    const canDec = !!(sess && JSON.stringify((sess.result && sess.result.capabilities) || []).includes('procedure_pseudo_code'));
    lines.push('## Provider', 'decompilation: ' + (canDec ? 'available' : 'unavailable') + ' (Ghidra on win32 handles PE/DOS only)', '');
    const rzOut = rz && rz.normalized_result && rz.normalized_result.stdout;
    if (rzOut) {
      const text = String(rzOut);
      const entry = text.match(/\n(0x[0-9a-f]+)\s+0x[0-9a-f]+\s+\S+\s+0x[0-9a-f]+\s+program/i);
      if (entry) lines.push('Entry point: ' + entry[1], '');
      lines.push('## Header / sections (rizin)', '```', ...text.split(/\r?\n/).slice(0, 70), '```', '');
    }
    const isum = imp && imp.normalized_result && imp.normalized_result.summary;
    if (isum) {
      lines.push('## Imports', 'coverage: ' + JSON.stringify(isum.coverage), '');
      for (const d of (isum.dlls && isum.dlls.items) || []) lines.push('- ' + d.name + ' (' + d.function_count + ')');
      lines.push('');
    }
    const esum = exp && exp.normalized_result && exp.normalized_result.summary;
    if (esum) lines.push('## Exports', 'count: ' + esum.export_count + ' dir: ' + JSON.stringify(esum.export_directory), '');
    const entry = read('entry.json');
    const enr = entry && entry.normalized_result;
    if (enr) lines.push('## Entry point pseudocode', 'parent evidence: ' + (enr.parent_evidence_id || enr.evidence_id || ''), '');
    const rzAnalysis = read('rizin-analysis.json');
    const rzStdout = rzAnalysis && rzAnalysis.normalized_result && rzAnalysis.normalized_result.stdout;
    if (rzStdout) {
      const rows = String(rzStdout).split(/\r?\n/).filter(Boolean);
      const count = rows[0] || '?';
      const fns = [];
      for (const line of rows.slice(1)) {
        const m = line.match(/^0x([0-9a-f]+)\s+(\d+)\s+(\d+)/i);
        if (!m) continue;
        const name = line.trim().split(/\s+/).pop();
        fns.push({ offset: parseInt(m[1], 16), size: parseInt(m[3], 10), name });
      }
      lines.push('## Rizin analysis', 'functions: ' + count, '');
      if (fns.length) {
        const top = fns.slice().sort((a, b) => b.size - a.size).slice(0, 10);
        lines.push('Top functions by size:');
        for (const f of top) lines.push('- ' + f.name + ' @ 0x' + f.offset.toString(16) + ' (' + f.size + 'B)');
        lines.push('');
      }
    }
    const hrows = hard && hard.normalized_result && hard.normalized_result.images && hard.normalized_result.images[0] && hard.normalized_result.images[0].rows;
    if (hrows) lines.push('## Hardening', ...hrows.map((r) => '- ' + r.property + ': ' + r.state), '');
    fs.writeFileSync(path.join(dir, 'digest.md'), lines.join('\n').slice(0, 6000));
    console.log('ok   digest', path.join(dir, 'digest.md'));
  } catch (e) {
    console.log('fail digest', String((e && e.message) || e));
  }

  for (const c of clients) { try { c.client.stop(); } catch (e) { /* ignore */ } }
  console.log('written to', dir);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
