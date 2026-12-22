// src/command_policy.js
// Destructive-command policy for the coding tools.
//
// The blocklist in core/security.js catches a set of obviously catastrophic
// commands. This layer adds an explicit destructive classification and an
// allowlist so callers can require approval (or a specific allowlist match)
// before a mutating command runs.
const { isDangerousCmd } = require('./core/security');

const DESTRUCTIVE = [
  /\brm\b/i,
  /\bdel\b/i,
  /\brmdir\b/i,
  /\brd\s+/i,
  /\berase\b/i,
  /\bremove-item\b/i,
  /\bfind\b[^\n]*\s-delete\b/i,
  /\bchmod\b/i,
  /\bchown\b/i,
  /\bicacls\b/i,
  /\bgit\s+(?:add|commit|merge|rebase|reset|clean|checkout|restore|rm|mv|stash|push|tag\s+-d|branch\s+-D|switch|switch\s+--discard)\b/i,
  /\bnpm\s+(?:install|update|ci|uninstall|rm|run|exec|dlx)\b/i,
  /\bpip3?\s+(?:install|uninstall|install\s+--user)\b/i,
  /\bcargo\s+(?:add|remove|install|update)\b/i,
  /\b(?:docker|podman)\s+(?:rm|rmi|container\s+rm|image\s+prune|volume\s+prune|system\s+prune|stop|kill|rm\s+-f)\b/i,
  /\b(?:shutdown|reboot|halt|poweroff)\b/i,
  /\bmkfs\b/i,
  /(?:^|[;&|]\s*)format(?:\.com)?\s+(?:[a-z]:|\/)/i,
  /(?:curl|wget|iwr|invoke-webrequest)[^|\n]*\|\s*(?:bash|sh|pwsh|powershell|iex)\b/i,
  // Interpreters that run arbitrary code from a string: the command text is a
  // program, not an argument, so it must be treated as destructive.
  /\b(?:node|deno|bun)\s+(?:-e|--eval|-p|--print)\b/i,
  /\bpython[0-9.]*\s+(?:-c|-m)\b/i,
  /\bdeno\s+(?:eval|run)\b/i,
  /\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]*\s-(?:c|command|enc|encodedcommand)\b/i,
  /\bcmd(?:\.exe)?\s+\/c\b/i,
  /\b(?:sh|bash|zsh|dash)\s+-c\b/i,
  /\bperl\s+-e\b|\bruby\s+-e\b|\bphp\s+-r\b/i,
  /\btruncate\s+-s\b/i,
];

const READ_ONLY = [
  /^\s*(?:pwd|ls|dir|echo|cat|head|tail|wc|stat|file|grep|rg|find\s+(?!.*\s-delete\b)|git\s+(?:status|diff|log|branch|show|remote|rev-parse|ls-files|fetch|describe|tag\s--list)|node\s+--version|npx\s+--version|npm\s+(?:ls|list|view|outdated|test|run\s+.*\btest\b)|python(?:\d+)?\s+--version|go\s+version|rustc\s+--version)\b/i,
];

function classifyCommand(command) {
  const cmd = String(command || '');
  if (DESTRUCTIVE.some((re) => re.test(cmd))) return 'destructive';
  if (READ_ONLY.some((re) => re.test(cmd))) return 'readonly';
  return 'unclassified';
}

function evaluateCommand(command, opts) {
  opts = opts || {};
  const cmd = String(command || '');
  if (isDangerousCmd(cmd)) {
    return { allowed: false, category: 'blocked', reason: 'dangerous command' };
  }
  const category = classifyCommand(cmd);
  if (category === 'destructive' && opts.allowDestructive !== true) {
    const allowed = (opts.allowedDestructive ? (Array.isArray(opts.allowedDestructive) ? opts.allowedDestructive : [opts.allowedDestructive]) : [])
    .some((pattern) => {
      try { return new RegExp(pattern).test(cmd); } catch (e) { return false; }
    });
    if (!allowed) {
      return {
        allowed: false,
        category,
        reason: 'destructive command requires explicit approval or an allowlist entry',
      };
    }
  }
  return { allowed: true, category };
}

module.exports = { DESTRUCTIVE, READ_ONLY, classifyCommand, evaluateCommand };