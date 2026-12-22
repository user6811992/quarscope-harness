const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-skills-'));
const skills = require('../src/skills');

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-proj-'));
const skillFile = (base, id, text) => {
  fs.mkdirSync(path.join(base, 'skills', id), { recursive: true });
  fs.writeFileSync(path.join(base, 'skills', id, 'SKILL.md'), text);
};

test('frontmatter provides the name and description, body stays clean', () => {
  skillFile(project, 'triage', '---\nname: Binary triage\ndescription: Order of operations for an unknown binary\n---\n\n1. Collect facts\n2. Strings\n');
  const s = skills.catalog(project).find((x) => x.id === 'triage');
  assert.strictEqual(s.name, 'Binary triage');
  assert.match(s.description, /Order of operations/);
  assert.strictEqual(s.body, '1. Collect facts\n2. Strings');
});

test('without frontmatter the first heading becomes the description', () => {
  skillFile(project, 'plain', '# Decode a frame format\n\nRead the length field first.\n');
  const s = skills.catalog(project).find((x) => x.id === 'plain');
  assert.strictEqual(s.description, 'Decode a frame format');
  assert.match(s.body, /Read the length field first/);
});

test('loading returns the body, rejects traversal and unknown ids', () => {
  const ok = skills.handle(project, { name: 'plain' });
  assert.strictEqual(ok.ok, true);
  assert.match(ok.output, /Read the length field first/);
  const bad = skills.handle(project, { name: '../secrets' });
  assert.strictEqual(bad.ok, false);
  const missing = skills.handle(project, { name: 'nope' });
  assert.strictEqual(missing.ok, false);
  assert.match(missing.output, /plain/);
});

test('a project skill overrides a user skill with the same id', () => {
  const globalDir = path.join(process.env.QUARSCOPE_DATA_DIR, 'skills');
  fs.mkdirSync(path.join(globalDir, 'triage'), { recursive: true });
  fs.writeFileSync(path.join(globalDir, 'triage', 'SKILL.md'), '# Global triage\n');
  const s = skills.catalog(project).find((x) => x.id === 'triage');
  assert.strictEqual(s.name, 'Binary triage');
});

test('a `when:` list auto-activates on matching words only', () => {
  skillFile(project, 'triggered', '---\nname: Triggered\ndescription: d\nwhen: pcap, wireshark\n---\nUse tshark.\n');
  const hit = skills.match(project, 'open this pcap in Wireshark please', 2);
  assert.deepStrictEqual(hit.map((s) => s.id), ['triggered']);
  const miss = skills.match(project, 'write a small website', 2);
  assert.deepStrictEqual(miss.map((s) => s.id), []);
});

test('a project skill reports that it overrides a global one', () => {
  const s = skills.catalog(project).find((x) => x.id === 'triage');
  assert.strictEqual(s.source, 'project');
  assert.strictEqual(s.overrides, true);
  const out = skills.handle(project, { name: 'triage' });
  assert.match(out.output, /skill source: project; overrides/);
});

test('the tool description lists the catalog and stays one line', () => {
  const def = skills.toolDef(project).function;
  assert.strictEqual(def.name, 'skill');
  assert.match(def.description, /Available: plain/);
  assert.ok(def.description.length < 2000);
});

test('the agent always exposes the skill tool', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/agent/run.js'), 'utf8');
  assert.match(src, /require\('\.\.\/skills'\)\.toolDef\(projectRoot\)/);
  assert.match(src, /name === 'skill'/);
  assert.match(src, /'todo_write', 'skill'/);
});
