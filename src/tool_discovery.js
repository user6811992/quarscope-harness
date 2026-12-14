// src/tool_discovery.js
// Progressive tool discovery: retrieve relevant tools by query instead of stuffing all schemas.
const STOPWORDS = new Set([
  'the', 'this', 'that', 'these', 'those', 'with', 'from', 'into', 'onto', 'your',
  'have', 'will', 'what', 'when', 'where', 'which', 'there', 'their', 'about',
  'please', 'using', 'used', 'can', 'could', 'would', 'should', 'you', 'for',
  'and', 'are', 'was', 'were', 'but', 'not', 'all', 'any', 'how', 'why', 'who',
  'its', 'is', 'to', 'of', 'in', 'on', 'at', 'by', 'or', 'as', 'be', 'do',
]);

// Tools that should survive ranking for any binary / RE-looking request.
const RE_CORE = [
  'open_binary',
  'binary_session',
  'inspect_pe_imports',
  'inspect_native_exports',
  'procedure_pseudo_code',
  'batch_decompile',
  'xrefs',
  'procedure_callers',
  'procedure_references',
  'list_procedures',
  'execute_rizin_command',
  'inspect_analysis_view',
];

const PATH_RE = /(?:[a-z]:\\|\\\\|\.(?:exe|dll|sys|bin|so|dylib|elf|apk|jar|dex|wasm|pyc|msi|pkg|dmg|iso|img|raw|pcap|evtx|sqlite)\b)/i;

function words(query) {
  // Quoted paths and drive-letter paths contribute noise ("c", "users", "project").
  // shortcut: an unquoted path containing spaces can still leak a word.
  const q = String(query || '')
    .replace(/"[^"]*"/g, ' ')
    .replace(/'[^']*'/g, ' ')
    .replace(/[a-z]:\\[^\s"']*/gi, ' ');
  const out = new Set();
  for (const w of q.toLowerCase().split(/[^a-z0-9_]+/)) {
    if (w.length < 3) continue;
    if (STOPWORDS.has(w)) continue;
    out.add(w);
  }
  return [...out];
}

function score(tool, query) {
  const f = tool.function || tool;
  const name = (f.name || '').toLowerCase();
  const desc = (f.description || '').toLowerCase();
  let s = 0;
  for (const w of words(query)) {
    if (name.includes(w)) s += 3;
    else if (desc.includes(w)) s += 1;
  }
  return s;
}

function discover(tools, query, k) {
  k = k || 12;
  const list = tools || [];
  if (list.length <= k) return list;

  const isPath = PATH_RE.test(String(query || ''));
  const core = [];
  if (isPath) {
    for (const suffix of RE_CORE) {
      const hit = list.find((t) => (t.function || t).name.endsWith(suffix) && !core.includes(t));
      if (hit) core.push(hit);
    }
  }
  const picked = new Set(core);
  const rest = list
    .filter((t) => !picked.has(t))
    .map((t) => ({ t, s: score(t, query) }))
    .filter((x) => x.s > 0);
  rest.sort((a, b) => b.s - a.s);

  const out = core.slice();
  for (const x of rest) {
    if (out.length >= k) break;
    out.push(x.t);
  }
  return out.slice(0, k);
}

module.exports = { discover, score, words, STOPWORDS, RE_CORE };
