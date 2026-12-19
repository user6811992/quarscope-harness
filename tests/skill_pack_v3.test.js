// tests/skill_pack_v3.test.js
// Audited adaptations from sickn33/agentic-awesome-skills and
// zhaoxuya520/reverse-skill (deferred-entry audit, 2026-12-18).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const AAS_COMMIT = '33a5115a373b65d2a27f30bf80bde86550ad9532';
const RE_COMMIT = 'b972ad0e90f26d8f044828f004da22a4a585da12';
const pack = require('../src/skill_pack_v2');
const defaults = require('../src/default_skills');
const hygiene = require('../src/skill_hygiene');
const scanner = require('../src/skill_scan');
const schema = require('../src/skill_schema');
const lint = require('../src/skill_lint');

const ADAPTED = [
  { name: 'audit-run-evidence', adaptedFrom: 'audit-agent-run-evidence', author: 'Agentic Awesome Skills contributors', license: 'CC-BY-4.0', source: 'https://github.com/sickn33/agentic-awesome-skills', sourceCommit: AAS_COMMIT },
  { name: 'prompt-regression-testing', adaptedFrom: 'ai-prompt-regression-testing', author: 'Ranjeet2063', license: 'CC-BY-4.0', source: 'https://github.com/sickn33/agentic-awesome-skills', sourceCommit: AAS_COMMIT },
  { name: 'harness-fault-injection', adaptedFrom: 'agent-harness-fault-injection', author: 'Whxuan0701', license: 'CC-BY-4.0', source: 'https://github.com/sickn33/agentic-awesome-skills', sourceCommit: AAS_COMMIT },
  { name: 'tool-routing-register', adaptedFrom: 'ai-agent-tool-routing', author: 'Ranjeet2063', license: 'CC-BY-4.0', source: 'https://github.com/sickn33/agentic-awesome-skills', sourceCommit: AAS_COMMIT },
  { name: 'package-install-review', adaptedFrom: 'npm-supply-chain-check', author: 'salemalem', license: 'CC-BY-4.0', source: 'https://github.com/sickn33/agentic-awesome-skills', sourceCommit: AAS_COMMIT },
  { name: 're-case-evidence-review', adaptedFrom: 'case-review', author: 'zhaoxuya520', license: 'MIT', source: 'https://github.com/zhaoxuya520/reverse-skill', sourceCommit: RE_COMMIT },
  { name: 're-ghidra-workflow', adaptedFrom: 'ghidra-reverse', author: 'zhaoxuya520', license: 'MIT', source: 'https://github.com/zhaoxuya520/reverse-skill', sourceCommit: RE_COMMIT },
  { name: 're-binary-diff', adaptedFrom: 'binary-diff', author: 'zhaoxuya520', license: 'MIT', source: 'https://github.com/zhaoxuya520/reverse-skill', sourceCommit: RE_COMMIT },
  { name: 're-protocol-recovery', adaptedFrom: 'protocol-reverse', author: 'zhaoxuya520', license: 'MIT', source: 'https://github.com/zhaoxuya520/reverse-skill', sourceCommit: RE_COMMIT },
  { name: 'security-audit', adaptedFrom: 'security-audit', author: 'Cloudflare, Inc.', license: 'MIT', source: 'https://github.com/cloudflare/security-audit-skill', sourceCommit: 'b76cf16b6b6b9d386f37ca15dbc8b4d292c9a7f6' },
];

test('v3: audited Agentic Awesome Skills and reverse-skill adaptations are bundled, clean and attributed', () => {
  assert.equal(pack.entries().length, 21);
  const bundledNames = defaults.list().map((s) => s.name);
  for (const item of ADAPTED) {
    const skill = pack.get(item.name);
    assert.ok(skill, 'missing adapted skill ' + item.name);
    assert.equal(skill.license, item.license, item.name + ' license');
    assert.equal(skill.source, item.source, item.name + ' source');
    assert.equal(skill.adaptedFrom, item.adaptedFrom, item.name + ' adaptedFrom');
    assert.equal(skill.sourceCommit, item.sourceCommit, item.name + ' sourceCommit');
    assert.equal(skill.author, item.author, item.name + ' author');
    assert.ok(bundledNames.includes(item.name), 'default_skills missing ' + item.name);
    assert.ok(defaults.get(item.name), 'default_skills.get failed for ' + item.name);

    const md = '---\nname: ' + skill.name + '\ndescription: ' + skill.description + '\nlicense: ' + skill.license + '\n---\n\n' + skill.body;
    assert.equal(schema.validateText(md).ok, true, item.name + ' schema invalid');
    const inspected = hygiene.inspectText(md, { packLicense: skill.license });
    assert.equal(inspected.ok, true, item.name + ': ' + JSON.stringify(inspected.issues));
    assert.equal(inspected.issues.length, 0);
    assert.deepEqual(scanner.scanText(md, item.name), [], item.name + ' scanner flagged adapted text');
    const issues = lint.lintEntries([skill]);
    assert.equal(lint.summarize(issues).errors, 0, JSON.stringify(issues));
  }
  const lintResult = lint.lintBundled();
  assert.ok(lintResult.skills >= 20);
  assert.equal(lint.summarize(lintResult.issues).errors, 0, JSON.stringify(lintResult.issues.filter((i) => i.severity === 'error')));
});

test('v3: license verification, audit report and THIRD_PARTY_NOTICES stay in sync', () => {
  const notices = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.ok(notices.includes('https://github.com/sickn33/agentic-awesome-skills'));
  assert.ok(notices.includes('https://github.com/zhaoxuya520/reverse-skill'));
  assert.ok(notices.includes(AAS_COMMIT));
  assert.ok(notices.includes(RE_COMMIT));
  assert.ok(notices.includes('CC BY 4.0'));
  assert.ok(notices.includes('https://creativecommons.org/licenses/by/4.0/'));
  assert.ok(notices.includes('Copyright (c) 2026 zhaoxuya520'));
  for (const item of ADAPTED) {
    assert.ok(notices.includes(item.adaptedFrom), 'notices missing upstream skill ' + item.adaptedFrom);
    assert.ok(notices.includes(item.name), 'notices missing adapted skill ' + item.name);
    assert.ok(notices.includes(item.author), 'notices missing author ' + item.author);
  }
  const audit = fs.readFileSync(path.join(ROOT, 'docs', 'SKILL-AUDIT-2026-12-18.md'), 'utf8');
  assert.ok(audit.includes(AAS_COMMIT));
  assert.ok(audit.includes(RE_COMMIT));
  assert.ok(audit.includes('npm-supply-chain-check'));
  assert.ok(audit.includes('skill/exec-shell'));
  assert.ok(audit.includes('zhaoxuya520/reverse-skill'));
  for (const item of ADAPTED) assert.ok(audit.includes(item.adaptedFrom) && audit.includes(item.name));
});
