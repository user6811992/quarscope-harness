const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const hs = require('../src/hybrid_search');

function tmpProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-hybrid-'));
  const write = (rel, text) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  };
  write('src/auth.js', 'function login(user, password) {\n  const sessionToken = createToken(user);\n  return sessionToken;\n}\n');
  write('src/billing.js', 'function refundInvoice(invoiceId) {\n  return { invoiceId, status: "refunded" };\n}\n');
  write('node_modules/dep.js', 'function login() { return "dependency"; }\n');
  return { root, write };
}

test('hybrid search finds code lexically and ignores ignored dirs', () => {
  const { root } = tmpProject();
  try {
    const index = hs.buildIndex({ roots: [root], includeMemory: false, maxFiles: 100 });
    assert.ok(index.chunks.length >= 2);
    assert.ok(!index.chunks.some((c) => c.path.includes('node_modules')));
    const login = hs.searchIndex(index, 'login session token', { k: 5 });
    assert.equal(login.results[0].path, 'src/auth.js');
    const refund = hs.searchIndex(index, 'refund invoice', { k: 5 });
    assert.equal(refund.results[0].path, 'src/billing.js');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('fusion keeps lexical-only and dense-only candidates', () => {
  const embedder = (text) => {
    const v = [0, 0];
    if (/login/.test(text)) v[0] = 1;
    if (/auth|invoice|refund/.test(text)) v[1] = 1;
    return v;
  };
  const index = {
    chunks: [
      { id: 'lex', source: 'code', path: 'a.js', root: '/r', startLine: 1, endLine: 1, text: 'function login() {}', embedding: embedder('login') },
      { id: 'dense', source: 'memory', path: 'memory:m1', root: 'memory', startLine: 1, endLine: 1, text: 'invoice refund policy', embedding: embedder('invoice') },
    ],
  };
  const r = hs.searchIndex(index, 'login auth', { k: 5, embedder, rrfK: 1 });
  assert.ok(r.results.some((x) => x.id === 'lex' && x.lexicalRank === 1));
  assert.ok(r.results.some((x) => x.id === 'dense' && x.denseRank === 1));
  assert.equal(r.results.length, 2);
});

test('memory chunks are searchable with their source', () => {
  const { root } = tmpProject();
  try {
    const index = hs.buildIndex({
      roots: [root],
      includeMemory: true,
      memories: [{ id: 'm1', text: 'rotate the API key before deploy', source: 'test' }],
      maxFiles: 100,
    });
    const r = hs.searchIndex(index, 'api key deploy', { k: 5 });
    assert.ok(r.results.some((x) => x.source === 'memory'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('empty query returns no results', () => {
  const { root } = tmpProject();
  try {
    const index = hs.buildIndex({ roots: [root], includeMemory: false });
    assert.deepEqual(hs.searchIndex(index, '   ').results, []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('CLI and API expose hybrid search', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.match(server, /\/api\/hybrid-search/);
  assert.match(server, /\/hybrid-search /);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(ui, /\/api\/hybrid-search/);
  assert.match(ui, /showHybrid/);
});