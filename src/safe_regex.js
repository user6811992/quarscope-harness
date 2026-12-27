// src/safe_regex.js
// Guarded regular expression compilation/execution for caller-supplied patterns.
// Rejects nested quantifiers and caps input length so untrusted patterns cannot
// stall the event loop with catastrophic backtracking (issues #89, #137).
const MAX_PATTERN_LEN = 256;
const MAX_INPUT_LEN = 8192;

// Detect nested quantifiers like (a+)+, (a*)+, (a|aa)+, and quantified groups
// containing a quantifier. Conservative: false positives only reject patterns.
function hasNestedQuantifier(pattern) {
  const s = String(pattern || '');
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i += 1; continue; }
    if (c === '[') {
      // Skip character class contents.
      i += 1;
      while (i < s.length && s[i] !== ']') { if (s[i] === '\\') i += 1; i += 1; }
      continue;
    }
    if (c === '(') { stack.push({ quantified: false, group: true }); continue; }
    if (c === ')' && stack.length) {
      const top = stack.pop();
      if (/^[*+?]|\{\d*,?\d*\}/.test(s.slice(i + 1))) {
        if (top.quantified) return true;
        // A quantified group with an inner quantifier is the classic ReDoS shape.
        if (hasQuantifier(s.slice(0, i).replace(/^\((?:\?[:=!<>][^)]*)?/, ''))) return true;
      }
      continue;
    }
    if ((c === '*' || c === '+' || c === '?') && stack.length && stack[stack.length - 1].group) {
      stack[stack.length - 1].quantified = true;
    }
  }
  return false;
}

function hasQuantifier(s) {
  return /[*+?]|\{\d*,?\d*\}/.test(String(s || '').replace(/\\./g, ''));
}

function compile(pattern, flags) {
  const s = String(pattern == null ? '' : pattern);
  if (s.length > MAX_PATTERN_LEN) throw new Error('regex pattern too long');
  if (hasNestedQuantifier(s)) throw new Error('regex pattern contains nested quantifiers');
  return new RegExp(s, typeof flags === 'string' ? flags.replace(/[^gimsuyd]/g, '') : undefined);
}

function test(pattern, input, flags) {
  const s = String(input == null ? '' : input);
  if (s.length > MAX_INPUT_LEN) throw new Error('regex input too long');
  return compile(pattern, flags).test(s);
}

module.exports = { MAX_PATTERN_LEN, MAX_INPUT_LEN, hasNestedQuantifier, compile, test };
