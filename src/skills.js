// src/skills.js
// Reusable playbooks: skills/<id>/SKILL.md, loaded on demand so the catalog
// costs one tool line instead of pasting instructions into every prompt.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const ID_RE = /^[a-z0-9._-]+$/i;

function dirs(projectRoot) {
  // User-local skills first, then project-native skills, then the shared
  // .agents/skills tree; later entries override earlier ones with the same id.
  const root = projectRoot || process.cwd();
  return [path.join(DATA_DIR, 'skills'), path.join(root, '.agents', 'skills'), path.join(root, 'skills')];
}

function parse(text, fallbackId) {
  let name = fallbackId;
  let description = '';
  let when = [];
  let body = text;
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (fm) {
    body = text.slice(fm[0].length);
    for (const line of fm[1].split(/\r?\n/)) {
      const m = /^([a-z_-]+):\s*(.*)$/i.exec(line.trim());
      if (!m) continue;
      const key = m[1].toLowerCase();
      if (key === 'name') name = m[2].trim();
      if (key === 'description') description = m[2].trim();
      if (key === 'when') when = m[2].split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    }
  }
  if (!description) {
    description = body.split(/\r?\n/).map((s) => s.replace(/^#+\s*/, '').trim()).find(Boolean) || '';
  }
  return { name, description: description.slice(0, 80), when, body: body.trim() };
}

function catalog(projectRoot) {
  const dirsList = dirs(projectRoot);
  const globalDir = dirsList[0];
  const out = new Map();
  for (let i = 0; i < dirsList.length; i++) {
    const dir = dirsList[i];
    const source = i === 0 ? 'global' : 'project';
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory() || !ID_RE.test(ent.name)) continue;
      const file = path.join(dir, ent.name, 'SKILL.md');
      try { if (!fs.lstatSync(file).isFile()) continue; } catch (e) { continue; }
      try {
        const p = parse(fs.readFileSync(file, 'utf8'), ent.name);
        out.set(ent.name, { id: ent.name, name: p.name, description: p.description, when: p.when, file, body: p.body, source });
      } catch (e) {}
    }
  }
  const list = [...out.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const s of list) {
    if (s.source === 'project') s.overrides = fs.existsSync(path.join(globalDir, s.id, 'SKILL.md'));
  }
  return list;
}

function match(projectRoot, query, max) {
  const q = String(query || '').toLowerCase();
  if (!q) return [];
  const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return catalog(projectRoot).filter((s) =>
    (s.when || []).some((w) => w.length >= 2 && new RegExp('\\b' + escape(w) + '\\b').test(q))
  ).slice(0, max || 2);
}

function handle(projectRoot, args) {
  const id = String((args && args.name) || '').trim();
  const list = catalog(projectRoot);
  if (!id) {
    return { ok: true, output: list.length
      ? list.map((s) => `${s.id}: ${s.name} — ${s.description}`).join('\n')
      : '(no skills installed; create skills/<id>/SKILL.md)' };
  }
  if (!ID_RE.test(id)) return { ok: false, output: 'invalid skill name: ' + id };
  const s = list.find((x) => x.id === id);
  if (!s) return { ok: false, output: 'no skill: ' + id + '. Available: ' + (list.map((x) => x.id).join(', ') || 'none') };
  // Source is visible so a project skill overriding a global one is not silent.
  const note = '\n\n[skill source: ' + s.source + (s.overrides ? '; overrides the user-level skill with this id' : '') + ']';
  // Tool output is pasted into context, so keep the body bounded.
  return { ok: true, output: (s.body + note).slice(0, 12050) };
}

function toolDef(projectRoot) {
  const list = catalog(projectRoot);
  const shown = list.slice(0, 20).map((s) => s.id + ' — ' + s.description).join('; ');
  const more = list.length > 20 ? ' (+' + (list.length - 20) + ' more)' : '';
  return {
    type: 'function',
    function: {
      name: 'skill',
      description: 'Load a reusable playbook (SKILL.md) by id and follow its steps. Call with no id to list the catalog. ' +
        (shown ? 'Available: ' + shown + more : 'No skills installed yet.'),
      parameters: { type: 'object', properties: { name: { type: 'string' } } },
    },
  };
}

module.exports = { catalog, handle, toolDef, parse, dirs, match };
