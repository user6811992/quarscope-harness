// scripts/bench-main.js
// Measure decode speed for a matrix of llama-server configs derived from
// data/local.json. Tests run on their own port; the main stack and watchdog
// must be stopped first. Does not modify local.json.
// Usage: node scripts/bench-main.js <matrix.json> [port]
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { loadConfig, buildArgs } = require('../src/local_stack');
const hardware = require('../src/hardware');

const matrixPath = process.argv[2];
const port = parseInt(process.argv[3] || '8090', 10);
if (!matrixPath) { console.error('usage: node scripts/bench-main.js <matrix.json> [port]'); process.exit(2); }
const matrix = JSON.parse(fs.readFileSync(matrixPath, 'utf8'));
const base = loadConfig();
const outDir = path.join(__dirname, '..', 'data', 'bench');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const results = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function chat(q, maxTokens) {
  const t = Date.now();
  const r = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'qwen4', messages: [{ role: 'user', content: q }], max_tokens: maxTokens, stream: false }),
    signal: AbortSignal.timeout(300000),
  });
  const j = await r.json();
  return { sec: (Date.now() - t) / 1000, gen: j.usage && j.usage.completion_tokens };
}

(async () => {
  for (const entry of matrix) {
    const cfg = Object.assign({}, base, entry, { port });
    const extra = Array.isArray(cfg.extraArgs) ? cfg.extraArgs.slice() : [];
    delete cfg.extraArgs;
    delete cfg.name;
    const { args } = buildArgs(cfg);
    args.push(...extra);
    console.log('\n=== ' + entry.name + ' ===');
    const proc = spawn(base.llamaBin, args, { windowsHide: true, stdio: 'ignore' });
    let healthy = false;
    for (let i = 0; i < 240; i++) {
      await sleep(1000);
      if (proc.exitCode !== null) break;
      try { const r = await fetch('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(1500) }); if (r.ok) { healthy = true; break; } } catch (e) {}
    }
    if (!healthy) {
      console.log('  failed to start');
      results.push({ name: entry.name, ok: false });
      try { proc.kill(); } catch (e) {}
      await sleep(3000);
      continue;
    }
    let amdFree = null;
    try { const d = hardware.listDevices().devices.find((x) => /5700/.test(x.name)); if (d) amdFree = d.freeMiB; } catch (e) {}
    const speeds = [];
    try {
      await chat('Say ok.', 8);
      const runs = entry.runs || 3;
      for (let i = 0; i < runs; i++) {
        const s = await chat('Explain in one paragraph how a TCP three-way handshake works.', 96);
        if (s.gen) speeds.push(s.gen / s.sec);
      }
    } catch (e) { console.log('  speed failed: ' + e.message); }
    const sorted = speeds.slice().sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
    console.log('  median ' + (median ? median.toFixed(2) : 'n/a') + ' tok/s | runs ' + speeds.map((x) => x.toFixed(2)).join(',') + (amdFree != null ? ' | AMD free ' + amdFree + ' MiB' : ''));
    results.push({ name: entry.name, ok: !!median, median: median ? +median.toFixed(2) : null, speeds: speeds.map((x) => +x.toFixed(2)), amdFreeMiB: amdFree, args: args.join(' ') });
    try { proc.kill(); } catch (e) {}
    for (let i = 0; i < 20 && proc.exitCode === null; i++) await sleep(500);
  }
  const out = path.join(outDir, 'matrix-' + stamp + '.json');
  fs.writeFileSync(out, JSON.stringify({ stamp, port, base: { model: base.model, nCpuMoe: base.nCpuMoe, context: base.context, devices: base.devices }, results }, null, 2));
  console.log('\nresults: ' + out);
  const best = results.filter((r) => r.ok).sort((a, b) => b.median - a.median)[0];
  if (best) console.log('BEST ' + best.name + ' ' + best.median + ' tok/s');
})();
