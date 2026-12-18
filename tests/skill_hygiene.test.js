// tests/skill_hygiene.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hygiene = require('../src/skill_hygiene');
const schema = require('../src/skill_schema');

function validSkill(body, extra) {
  return '---\nname: sample-skill\ndescription: Use this sample skill to verify hygiene checks.\n' + (extra || '') + '---\n\n# Sample skill\n\n' + (body || 'Read the docs and explain the result.') + '\n';
}

test('skill hygiene: validates encoding, license, non-English text and schema', () => {
  const ok = hygiene.inspectText(validSkill(), { packLicense: 'MIT' });
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  assert.equal(ok.missingRefs.length, 0);

  const noLicense = hygiene.inspectText(validSkill());
  assert.equal(noLicense.ok, false);
  assert.ok(noLicense.issues.some((i) => i.code === 'license-missing'));
  assert.ok(hygiene.inspectText(validSkill('', 'license: MIT\n')).ok);

  const damaged = hygiene.inspectText(validSkill('bad \uFFFD text'), { packLicense: 'MIT' });
  assert.ok(damaged.issues.some((i) => i.code === 'encoding-damage'));

  const hidden = hygiene.inspectText(validSkill('hidden \u202E bidi'), { packLicense: 'MIT' });
  assert.ok(hidden.issues.some((i) => i.code === 'format-controls'));

  const cjk = hygiene.inspectText(validSkill('\u8fd9\u662f\u4e2d\u6587\u5185\u5bb9\u7528\u4e8e\u6d4b\u8bd5'), { packLicense: 'MIT' });
  assert.ok(cjk.issues.some((i) => i.code === 'non-english'));
  assert.equal(hygiene.inspectText(validSkill('\u8fd9\u662f\u4e2d\u6587\u5185\u5bb9\u7528\u4e8e\u6d4b\u8bd5'), { packLicense: 'MIT', allowNonEnglish: true }).ok, true);

  const invalidUtf8 = hygiene.inspectBuffer(Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0xff, 0xfe, 0x0a]), { packLicense: 'MIT' });
  assert.ok(invalidUtf8.issues.some((i) => i.code === 'invalid-utf8'));
});

test('skill hygiene: flags and strips pack-coupled bootstrap sections but keeps workflow content', () => {
  const text = [
    '---', 'name: malware-analysis', 'description: Analyze suspected malware with static and dynamic checks.', '---', '',
    '# Malware Analysis', '',
    '## ACTION REQUIRED（read first）', '',
    '1. `NOW`: read `../field-journal/precedent-reverse.md`',
    '2. `NEXT`: read `../tool-index.md` and bootstrap tools', '',
    '## Workflow', '',
    '1. Hash the sample.',
    '2. Extract indicators.',
    '',
  ].join('\n');
  const res = hygiene.inspectText(text, { packLicense: 'MIT', dir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.issues.some((i) => i.code === 'bootstrap-preamble'));
  assert.ok(res.warnings.some((w) => w.code === 'missing-relative-refs'));

  const cleaned = hygiene.cleanSkillText(text, { dir: '/nonexistent-dir' });
  assert.equal(cleaned.includes('ACTION REQUIRED'), false);
  assert.equal(cleaned.includes('field-journal'), false);
  assert.equal(cleaned.includes('## Workflow'), true);
  assert.equal(cleaned.includes('Hash the sample.'), true);
  assert.equal(cleaned.includes('\r'), false);
  const after = hygiene.inspectText(cleaned, { packLicense: 'MIT', dir: os.tmpdir() });
  assert.equal(after.issues.some((i) => i.code === 'bootstrap-preamble'), false);
  assert.equal(after.missingRefs.length, 0);
  assert.equal(schema.validateText(cleaned).ok, true);
});

test('skill hygiene: resolves relative references and cleans BOM/format controls/missing links', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-skill-hygiene-'));
  try {
    fs.writeFileSync(path.join(dir, 'tools.md'), '# Tools\n');
    const text = '\uFEFF' + validSkill('See [tools](tools.md) and [missing](missing.md) and `./gone.md`.\n\n\n\n\r\nEnd\u200B', 'license: MIT\n');
    const inspected = hygiene.inspectText(text, { dir });
    assert.ok(inspected.warnings.some((w) => w.code === 'bom'));
    assert.ok(inspected.issues.some((i) => i.code === 'format-controls'));
    assert.deepEqual(inspected.missingRefs.sort(), ['./gone.md', 'missing.md'].sort());

    const cleaned = hygiene.cleanSkillText(text, { dir, stripMissingRefs: true });
    assert.equal(cleaned.charCodeAt(0) === 0xFEFF, false);
    assert.equal(cleaned.includes('\r'), false);
    assert.equal(cleaned.includes('\u200B'), false);
    assert.equal(cleaned.includes('[missing](missing.md)'), false);
    assert.equal(cleaned.includes('missing'), true);
    assert.equal(cleaned.includes('[tools](tools.md)'), true);
    const after = hygiene.inspectText(cleaned, { dir, packLicense: 'MIT' });
    assert.equal(after.ok, true, JSON.stringify(after.issues));
    assert.equal(after.missingRefs.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('skill hygiene: auditDir summarizes a directory and CLI script is wired', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-skill-audit-'));
  try {
    fs.mkdirSync(path.join(dir, 'good'));
    fs.mkdirSync(path.join(dir, 'bad'));
    fs.mkdirSync(path.join(dir, 'tests'));
    fs.writeFileSync(path.join(dir, 'good', 'SKILL.md'), validSkill());
    fs.writeFileSync(path.join(dir, 'bad', 'SKILL.md'), '---\nname: bad\ndescription: short\n---\n\n## ACTION REQUIRED\n1. read `../tool-index.md`\n');
    fs.writeFileSync(path.join(dir, 'tests', 'SKILL.md'), 'ignored test fixture');
    const r = hygiene.auditDir(dir, { packLicense: 'MIT' });
    assert.equal(r.summary.skills, 2);
    assert.equal(r.summary.ok, 1);
    assert.equal(r.summary.failed, 1);
    assert.ok(r.summary.issuesByCode['bootstrap-preamble'] >= 1);
    assert.ok(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'audit-skill-sources.js'), 'utf8').includes('auditDir'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
