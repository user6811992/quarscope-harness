// src/id_validate.js
// Shared allowlist validation for file-backed identifiers (IDs, names, skills).
// Preserves separators/dots required by existing APIs while rejecting traversal.
const path = require('path');
const security = require('./core/security');

const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

function isValidId(value) {
  const s = String(value == null ? '' : value).trim();
  return s.length > 0 && s !== '.' && s !== '..' && !s.includes('\0') && ID_RE.test(s);
}

// Returns the validated identifier or throws a 400 error. When baseDir is
// supplied, also verifies the resolved target stays inside baseDir.
function assertSafeId(value, baseDir, ext, label) {
  const s = String(value == null ? '' : value).trim();
  if (!isValidId(s)) {
    throw Object.assign(new Error((label || 'invalid id') + ': contains disallowed characters'), { status: 400 });
  }
  if (baseDir) {
    const realBase = security.realpathLoose(path.resolve(baseDir));
    const target = path.resolve(baseDir, ext ? s + ext : s);
    const real = security.realpathLoose(target);
    if (!security.isInside(realBase, real)) {
      throw Object.assign(new Error((label || 'invalid id') + ': outside allowed directory'), { status: 400 });
    }
  }
  return s;
}

module.exports = { ID_RE, isValidId, assertSafeId };
