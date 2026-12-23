// src/search_worker.js
// Recursive content search in a worker thread: a pathological (but syntactically
// valid) regex can be terminated from the parent with a wall-clock timeout.
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');

const { root, pattern, flags, limit, projectRoot, excludeDir } = workerData || {};

try {
  const re = new RegExp(pattern, flags);
  const results = [];
  const MAX_FILE = 512 * 1024;
  const walk = (dir) => {
    if (results.length >= limit) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (results.length >= limit) return;
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      // Harness state (secrets, sessions) is never searchable.
      if (excludeDir && path.resolve(full).toLowerCase().startsWith(path.resolve(excludeDir).toLowerCase())) continue;
      if (e.isDirectory()) { walk(full); continue; }
      let st;
      try { st = fs.statSync(full); } catch (e) { continue; }
      if (!st.isFile() || st.size > MAX_FILE) continue;
      let txt;
      try { txt = fs.readFileSync(full, 'utf8'); } catch (e) { continue; }
      const lines = txt.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.length > 4096) continue;
        if (re.test(line)) {
          results.push(path.relative(projectRoot || root, full) + ':' + (i + 1) + ': ' + line.trim().slice(0, 300));
          if (results.length >= limit) return;
        }
      }
    }
  };
  walk(root);
  if (parentPort) parentPort.postMessage({ ok: true, results });
} catch (e) {
  if (parentPort) parentPort.postMessage({ ok: false, error: String((e && e.message) || e) });
}
