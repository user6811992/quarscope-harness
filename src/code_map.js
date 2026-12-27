// src/code_map.js
// Code intelligence map: calls, data flow, control flow, class hierarchy (regex-based, local).
const fs = require('fs');
const path = require('path');
const { walkFiles } = require('./indexing/codeindex');

const EXT = /\.(js|ts|tsx|jsx|py|go|rs|java)$/i;

const IMPORT_EXTS = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java'];

function resolveImport(fromFile, spec, root) {
  if (!spec || !spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  const rootAbs = path.resolve(root);
  for (const ext of IMPORT_EXTS) {
    const candidates = ext ? [base + ext] : [base, path.join(base, 'index.js'), path.join(base, 'index.ts'), path.join(base, 'index.tsx')];
    for (const cand of candidates) {
      const rel = path.relative(rootAbs, cand);
      if (!rel || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) continue;
      try { if (fs.statSync(cand).isFile()) return rel.split(path.sep).join('/'); } catch (e) {}
    }
  }
  return null;
}

function analyzeFile(file, root, opts) {
  opts = opts || {};
  const maxBytes = Math.max(1024, Math.min(Number(opts.maxBytes) || 1024 * 1024, 16 * 1024 * 1024));
  let text;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    if (st.size > maxBytes) {
      const rel = path.relative(root, file);
      return { path: rel, calls: [], dataFlow: [], control: [], hierarchy: [], imports: [], edges: [], truncated: true };
    }
    text = fs.readFileSync(file, 'utf8');
  } catch (e) { return null; }
  const lines = text.split(/\r?\n/);
  const calls = [], dataFlow = [], control = [], hierarchy = [];
  lines.forEach((line, i) => {
    const callsInLine = line.match(/\b([A-Za-z_]\w*)\s*\(/g) || [];
    for (const c of callsInLine.slice(0, 5)) calls.push({ line: i + 1, name: c.replace(/\s*\($/, '') });
    const assign = line.match(/^\s*(?:const|let|var|self\.|this\.)?\s*(\w+)\s*=\s*(.+)$/);
    if (assign && assign[1].length < 40) dataFlow.push({ line: i + 1, target: assign[1], source: assign[2].slice(0, 60) });
    if (/^\s*(if|for|while|switch|try|match|case)\b/.test(line)) control.push({ line: i + 1, kind: line.trim().split(/\s|[\({]/)[0] });
    const ext = line.match(/\b(?:class|struct|interface)\s+(\w+)(?:\s*:\s*|\s+extends\s+)(\w+)/);
    if (ext) hierarchy.push({ line: i + 1, name: ext[1], parent: ext[2] });
  });
  const relPath = path.relative(root, file);
  const imports = [];
  // Bounded, linear-time patterns: no [^'"]+ scanning to the end of the file
  // for every `import` token (which caused quadratic backtracking / event-loop stalls).
  const importRes = [
    /\brequire\s*\(\s*['"]([^'"\n]{1,512})['"]/g,
    /\bimport\s*\(\s*['"]([^'"\n]{1,512})['"]/g,
    /\bimport\s+['"]([^'"\n]{1,512})['"]/g,
    /\bimport\s+[^;'"\n]{0,200}?\s+from\s+['"]([^'"\n]{1,512})['"]/g,
  ];
  const relSelf = relPath.split(path.sep).join('/');
  for (const importRe of importRes) {
    let im;
    while ((im = importRe.exec(text)) !== null && imports.length < 100) {
      const to = resolveImport(file, im[1], root);
      if (to && to !== relSelf && !imports.includes(to)) imports.push(to);
    }
    if (imports.length >= 100) break;
  }
  const edges = imports.map((to) => ({ from: relPath.split(path.sep).join('/'), to }));
  return { path: relPath, calls: calls.slice(0, 100), dataFlow: dataFlow.slice(0, 100), control: control.slice(0, 100), hierarchy, imports, edges };
}

function build(root, maxFiles, opts) {
  root = root || process.cwd();
  const files = [];
  walkFiles(root, files);
  const map = [];
  for (const f of files) {
    if (map.length >= (maxFiles || 200)) break;
    if (!EXT.test(f)) continue;
    const a = analyzeFile(f, root, opts);
    if (a) map.push(a);
  }
  return map;
}

module.exports = { analyzeFile, build };
