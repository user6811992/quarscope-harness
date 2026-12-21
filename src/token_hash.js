// src/token_hash.js
// Tokens are high-entropy; SHA-256 is sufficient at rest. Never log the token.
const crypto = require('crypto');

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

module.exports = { hashToken };