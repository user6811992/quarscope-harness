// src/agent/tool_output.js
// Format tool output for both the UI and the model without silent truncation.
function formatPreview(value, limit, compression) {
  const full = String(value == null ? '' : value);
  limit = limit > 0 ? limit : 8000;
  if (compression > 0) {
    const compressed = require('../output_compress').compress(full, compression);
    if (full.length > limit) return compressed + '\n\n...[truncated from ' + full.length + ' chars]';
    return compressed;
  }
  if (full.length <= limit) return full;
  return full.slice(0, limit) + '\n\n...[truncated: showed ' + limit + ' of ' + full.length + ' chars; re-read with a smaller maxBytes or a byte range]';
}

module.exports = { formatPreview };
