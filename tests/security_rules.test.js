const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rules = require('../src/security_rules');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-sec-'));
}

test('schema: every rule has id, severity, CWE, language and pattern', () => {
  const all = [...rules.PROVIDER_RULES, ...rules.AGENT_CONFIG_RULES];
  assert.ok(all.length >= 7);
  for (const rule of all) {
    assert.equal(typeof rule.id, 'string');
    assert.ok(['low', 'medium', 'high'].includes(rule.severity));
    assert.match(rule.cwe, /^CWE-\d+$/);
    assert.equal(typeof rule.language, 'string');
    assert.ok(rule.pattern instanceof RegExp);
  }
});

test('provider: flags a fake OpenAI key', () => {
  const text = 'const client = new OpenAI({ apiKey: "sk-proj-abcdefghijklmnopqrstuvwxyz123456" });';
  const found = rules.scanText(text, { language: 'js', filePath: 'app.js' });
  assert.ok(found.some((f) => f.id === 'provider-openai-key'));
});

test('provider: low-entropy placeholder is not flagged', () => {
  const text = 'const apiKey = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";';
  const found = rules.scanText(text, { language: 'js', filePath: 'placeholder.js' });
  assert.equal(found.length, 0);
});

test('provider: .env assignment is flagged, placeholder is not', () => {
  const real = rules.scanText('API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456\n', {
    language: 'env', filePath: '.env',
  });
  assert.ok(real.some((f) => f.id === 'provider-openai-key'));

  const fake = rules.scanText('API_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxx\n', {
    language: 'env', filePath: '.env',
  });
  assert.equal(fake.length, 0);
});

test('agent config: auto-approve and destructive command are flagged', () => {
  const text = 'autoApprove: true\nrun: rm -rf /\n';
  const found = rules.scanText(text, {
    language: 'agent-config', filePath: '.cursorrules', agentConfig: true,
  });
  assert.ok(found.some((f) => f.id === 'agent-auto-approve-destructive'));
  assert.ok(found.some((f) => f.id === 'agent-dangerous-command'));
});

test('agent config: unbounded timeout and traversal are flagged', () => {
  const text = 'timeout: 0\nworkdir: "../../etc"\n';
  const found = rules.scanText(text, {
    language: 'agent-config', filePath: 'AGENTS.md', agentConfig: true,
  });
  assert.ok(found.some((f) => f.id === 'agent-unbounded-tools'));
  assert.ok(found.some((f) => f.id === 'agent-path-traversal'));
});

test('docs are not scanned as agent config', () => {
  const text = 'autoApprove: true\nrm -rf /\n';
  assert.equal(rules.scanText(text, { language: 'markdown', filePath: 'docs/GUIDE.md' }).length, 0);
  assert.equal(rules.scanText(text, { language: 'markdown', filePath: 'README.md' }).length, 0);
});

test('allowlisted paths are skipped', () => {
  const text = 'const apiKey = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";';
  assert.equal(rules.scanText(text, { language: 'js', filePath: 'node_modules/x.js' }).length, 0);
  assert.equal(rules.scanText(text, { language: 'js', filePath: 'C:/repo/docs/x.js' }).length, 0);
});

test('scanDirectory: flags code and agent config, skips docs', () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, 'docs'));
    fs.writeFileSync(path.join(dir, 'app.js'), 'const apiKey = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";\n');
    fs.writeFileSync(path.join(dir, '.cursorrules'), 'autoApprove: true\n');
    fs.writeFileSync(path.join(dir, 'docs', 'GUIDE.md'), 'autoApprove: true\n');

    const result = rules.scanDirectory(dir);
    assert.ok(result.reportOnly);
    assert.ok(result.counts.high >= 2);
    assert.ok(result.findings.every((f) => !f.file.includes('docs')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
