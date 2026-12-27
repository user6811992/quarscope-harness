// src/context_files.js
// Repo-scoped agent briefings: AGENTS.md / CLAUDE.md / .quarscope/context.md.
const fs = require('fs');
const path = require('path');
const NAMES = ['AGENTS.md', 'CLAUDE.md', '.quarscope/context.md'];

function load(root) {
  root = path.resolve(root || process.cwd());
  const found = [];
  let dir = root;
  for (let i = 0; i < 12; i++) {
    for (const n of NAMES) {
      const p = path.join(dir, n);
      // Use lstatSync to avoid following symlinks; check for containment
      let stat;
      try { stat = fs.lstatSync(p); } catch (e) {} // not a file we can access
      if (stat && !stat.isSymbolicLink() && stat.isFile()) {
        // Reject hardlinks to files outside the walked tree: lstat cannot tell
        // them apart from regular files, but st.nlink > 1 signals a hardlink.
        if (stat.nlink > 1 || stat.size > 1024 * 1024) continue;
        try { found.push({ path: p, content: fs.readFileSync(p, 'utf8') }); } catch (e) {}
      } else if (stat && stat.isSymbolicLink()) {
        // For symlinks, resolve realpath and verify it stays within project root
        try {
          const real = fs.realpathSync(p);
          const realStat = fs.statSync(real);
          if ((real.startsWith(root + path.sep) || real === root) && realStat.size <= 1024 * 1024) {
            try { found.push({ path: p, content: fs.readFileSync(p, 'utf8') }); } catch (e) {}
          }
        } catch (e) {}
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return found;
}

function systemText(root) {
  const files = load(root);
  if (!files.length) return '';
  return 'Project context files:\n\n' + files.map((f) => '### ' + path.relative(root, f.path) + '\n' + f.content).join('\n\n---\n\n');
}

function inject(messages, root) {
  const text = systemText(root);
  if (!text) return messages || [];
  return [{ role: 'system', content: text }].concat(messages || []);
}

module.exports = { load, systemText, inject, NAMES };
