// Hybrid lexical + dense search for code and memory.
//
// Default embeddings are local feature-hash vectors (no network, no extra deps).
// Pass an `embedder` for a real embedding model/endpoint. Lexical search keeps
// exact identifiers and strings findable; dense fusion improves paraphrases.
const fs = require('fs');
const path = require('path');
const { embed, cosine } = require('./semantic_tools');

const DEFAULT_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java',
  '.c', '.h', '.cpp', '.cc', '.cxx', '.cs', '.php', '.rb', '.sh', '.bash',
  '.zsh', '.ps1', '.sql', '.html', '.css', '.scss', '.json', '.yaml', '.yml',
  '.toml', '.ini', '.md', '.txt',
]);
const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'coverage',
  '.venv', 'venv', '__pycache__', '.idea', '.vscode', 'vendor', 'target',
  'bin', 'obj', '.next', '.nuxt', 'data', '.quarscope',
]);
const DEFAULT_CHUNK_LINES = 40;
const DEFAULT_OVERLAP_LINES = 8;
const DEFAULT_MAX_BYTES = 1024 * 1024;
// Hard caps on total indexing work to avoid blocking the event loop / OOM.
const DEFAULT_MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_CHUNKS = 4000;
const DEFAULT_MAX_MEMORIES = 500;
const DEFAULT_MAX_MEMORY_BYTES = 64 * 1024;

class IndexLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IndexLimitError';
    this.status = 413;
  }
}

function tokenize(text) {
  const s = String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ');
  return s.toLowerCase().match(/[a-z0-9]+/g) || [];
}

function chunkText(text, meta = {}) {
  const lines = String(text || '').split(/\r?\n/);
  const size = Math.max(1, meta.chunkLines || DEFAULT_CHUNK_LINES);
  const overlap = Math.max(0, Math.min(meta.overlapLines ?? DEFAULT_OVERLAP_LINES, size - 1));
  const step = Math.max(1, size - overlap);
  const out = [];
  for (let start = 0; start < lines.length; start += step) {
    const end = Math.min(lines.length, start + size);
    const body = lines.slice(start, end).join('\n');
    if (body.trim()) out.push(Object.assign({}, meta, { startLine: start + 1, endLine: end, text: body }));
    if (end >= lines.length) break;
  }
  return out;
}

function collectCode(roots, opts = {}) {
  const extensions = new Set(opts.extensions || DEFAULT_EXTENSIONS);
  const maxFiles = opts.maxFiles || 2000;
  const maxBytes = opts.maxBytes || DEFAULT_MAX_BYTES;
  const maxTotalBytes = opts.maxTotalBytes || DEFAULT_MAX_TOTAL_BYTES;
  const maxChunks = opts.maxChunks || DEFAULT_MAX_CHUNKS;
  const chunks = [];
  let files = 0;
  let totalBytes = 0;
  let truncated = false;
  const visit = (root, dir) => {
    if (files >= maxFiles || truncated) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (files >= maxFiles || truncated) break;
      if (e.isDirectory()) {
        if (IGNORED_DIRS.has(e.name)) continue;
        visit(root, path.join(dir, e.name));
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!extensions.has(ext)) continue;
        const full = path.join(dir, e.name);
        let st;
        try { st = fs.statSync(full); } catch (e) { continue; }
        if (!st.isFile() || st.size > maxBytes) continue;
        if (totalBytes + st.size > maxTotalBytes || chunks.length > maxChunks) { truncated = true; break; }
        let content;
        try { content = fs.readFileSync(full, 'utf8'); } catch (e) { continue; }
        if (content.includes('\0')) continue;
        files += 1;
        totalBytes += st.size;
        const rel = path.relative(root, full).split(path.sep).join('/');
        const base = `code:${root}::${rel}`;
        const fileChunks = chunkText(content, {
          source: 'code',
          path: rel,
          root,
          chunkLines: opts.chunkLines,
          overlapLines: opts.overlapLines,
        }).map((c) => Object.assign({}, c, { id: `${base}:${c.startLine}` }));
        if (chunks.length + fileChunks.length > maxChunks) { truncated = true; break; }
        chunks.push(...fileChunks);
      }
    }
  };
  for (const root of roots) {
    const abs = path.resolve(root);
    visit(abs, abs);
  }
  return { chunks, files, bytes: totalBytes, truncated };
}

function listMemoriesSafe() {
  try {
    const db = require('./storage/db');
    if (typeof db.listMemories !== 'function') return [];
    return db.listMemories() || [];
  } catch (e) {
    return [];
  }
}

function buildIndex(opts = {}) {
  const roots = (opts.roots || [process.cwd()]).flatMap((r) => (Array.isArray(r) ? r : [r])).map(String).filter(Boolean);
  const includeMemory = opts.includeMemory !== false;
  const embedder = opts.embedder || embed;
  const maxChunks = opts.maxChunks || DEFAULT_MAX_CHUNKS;
  const maxMemories = opts.maxMemories || DEFAULT_MAX_MEMORIES;
  const maxMemoryBytes = opts.maxMemoryBytes || DEFAULT_MAX_MEMORY_BYTES;
  const code = collectCode(roots, {
    maxFiles: opts.maxFiles,
    maxBytes: opts.maxBytes,
    maxTotalBytes: opts.maxTotalBytes,
    maxChunks,
    chunkLines: opts.chunkLines,
    overlapLines: opts.overlapLines,
  });
  const chunks = code.chunks.map((c) => Object.assign({}, c, { embedding: embedder(c.text) }));
  let memoryCount = 0;
  let truncated = code.truncated;
  if (includeMemory) {
    const rows = opts.memories === undefined ? listMemoriesSafe() : opts.memories;
    if ((rows || []).length > maxMemories) truncated = true;
    for (const m of (rows || []).slice(0, maxMemories)) {
      let text = String((m && m.text) || '');
      if (!text.trim()) continue;
      if (text.length > maxMemoryBytes) { text = text.slice(0, maxMemoryBytes); truncated = true; }
      if (chunks.length >= maxChunks) { truncated = true; break; }
      const id = `memory:${m.id || memoryCount + 1}`;
      chunks.push({
        id,
        source: 'memory',
        path: `memory:${m.id || memoryCount + 1}`,
        root: 'memory',
        startLine: 1,
        endLine: text.split(/\r?\n/).length,
        text,
        embedding: Array.isArray(m.embedding) && m.embedding.length ? m.embedding : embedder(text),
      });
      memoryCount += 1;
    }
  }
  return {
    chunks,
    meta: {
      roots,
      files: code.files,
      bytes: code.bytes,
      memories: memoryCount,
      chunks: chunks.length,
      truncated,
      builtAt: new Date().toISOString(),
    },
  };
}

function bm25Scores(chunks, query, opts = {}) {
  const k1 = opts.k1 === undefined ? 1.2 : opts.k1;
  const b = opts.b === undefined ? 0.75 : opts.b;
  const docs = chunks.map((c) => tokenize(c.text));
  const n = docs.length;
  const scores = new Map();
  if (!n) return scores;
  const df = new Map();
  for (const toks of docs) for (const t of new Set(toks)) df.set(t, (df.get(t) || 0) + 1);
  const lengths = docs.map((t) => t.length);
  const avgdl = lengths.reduce((a, b) => a + b, 0) / n || 1;
  for (const term of new Set(tokenize(query))) {
    const termDf = df.get(term) || 0;
    if (!termDf) continue;
    const idf = Math.log(1 + (n - termDf + 0.5) / (termDf + 0.5));
    docs.forEach((toks, i) => {
      const tf = toks.reduce((acc, t) => acc + (t === term ? 1 : 0), 0);
      if (!tf) return;
      const dl = lengths[i] || 1;
      const id = chunks[i].id || String(i);
      scores.set(id, (scores.get(id) || 0) + idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgdl)))));
    });
  }
  return scores;
}

function positiveRanks(scores) {
  const ranks = new Map();
  [...scores.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0])))
    .forEach(([id], i) => ranks.set(id, i + 1));
  return ranks;
}

function searchIndex(index, query, opts = {}) {
  const q = String(query || '').trim();
  const k = Math.max(0, Math.min(200, opts.k === undefined ? 10 : opts.k));
  if (!q || k === 0) return { query: q, results: [] };
  const chunks = (index && index.chunks) || [];
  const embedder = opts.embedder || embed;
  const byId = new Map(chunks.map((c, i) => [c.id || String(i), c]));
  const ids = [...byId.keys()];
  const lex = bm25Scores(chunks, q, opts);
  const qe = embedder(q);
  const dense = new Map();
  for (const c of chunks) {
    const id = c.id || String(ids.indexOf(c));
    const e = Array.isArray(c.embedding) && c.embedding.length ? c.embedding : embedder(c.text);
    const s = cosine(qe, e);
    if (s > 0) dense.set(id, s);
  }
  const lexRanks = positiveRanks(lex);
  const denseRanks = positiveRanks(dense);
  const rrfK = opts.rrfK === undefined ? 60 : opts.rrfK;
  const lw = opts.lexicalWeight === undefined ? 1 : opts.lexicalWeight;
  const dw = opts.denseWeight === undefined ? 1 : opts.denseWeight;
  const fused = new Map();
  for (const id of ids) {
    const lr = lexRanks.get(id) || 0;
    const dr = denseRanks.get(id) || 0;
    if (!lr && !dr) continue;
    fused.set(id, {
      score: (lw / (rrfK + lr)) + (dw / (rrfK + dr)),
      lexicalScore: lex.get(id) || 0,
      denseScore: dense.get(id) || 0,
      lexicalRank: lr,
      denseRank: dr,
    });
  }
  const results = [...fused.entries()]
    .sort((a, b) => (b[1].score - a[1].score) || String(a[0]).localeCompare(String(b[0])))
    .slice(0, k)
    .map(([id, s]) => {
      const c = byId.get(id) || {};
      return {
        id,
        source: c.source || 'code',
        path: c.path || '',
        root: c.root || '',
        startLine: c.startLine || 0,
        endLine: c.endLine || 0,
        text: c.text || '',
        score: s.score,
        lexicalScore: s.lexicalScore,
        denseScore: s.denseScore,
        lexicalRank: s.lexicalRank,
        denseRank: s.denseRank,
      };
    });
  return { query: q, results };
}

function hybridSearch(opts = {}) {
  const query = String(opts.query || opts.q || '').trim();
  // Never build an index for an empty query: avoids unbounded synchronous work.
  if (!query) return { query: '', results: [], counts: { chunks: 0, code: 0, memory: 0, files: 0, memories: 0 }, meta: { roots: (opts.roots || [process.cwd()]).flatMap((r) => (Array.isArray(r) ? r : [r])).map(String).filter(Boolean), files: 0, bytes: 0, memories: 0, chunks: 0, truncated: false, builtAt: new Date().toISOString() } };
  const index = buildIndex(opts);
  const searched = searchIndex(index, query, opts);
  return {
    query,
    results: searched.results,
    counts: {
      chunks: index.chunks.length,
      code: index.chunks.filter((c) => c.source === 'code').length,
      memory: index.chunks.filter((c) => c.source === 'memory').length,
      files: index.meta.files,
      memories: index.meta.memories,
    },
    meta: index.meta,
  };
}

module.exports = {
  IndexLimitError,
  DEFAULT_MAX_TOTAL_BYTES,
  DEFAULT_MAX_CHUNKS,
  DEFAULT_MAX_MEMORIES,
  tokenize,
  chunkText,
  collectCode,
  buildIndex,
  bm25Scores,
  searchIndex,
  hybridSearch,
  DEFAULT_EXTENSIONS,
  IGNORED_DIRS,
};