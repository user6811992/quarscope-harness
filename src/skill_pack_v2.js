// src/skill_pack_v2.js
// Curated Wave 3D skill pack v2. Bodies are condensed adaptations of MIT-licensed
// upstream skills; full attribution is in THIRD_PARTY_NOTICES.md.
// Sources:
// - addyosmani/agent-skills (MIT, Copyright (c) 2025 Addy Osmani, commit 57d90c8)
// - aicodeking/deepseek-stack (MIT, Copyright (c) 2026 AICodeKing, commit d4f1ebe)
const SKILLS = {
  tdd_workflow: {
    name: 'tdd-workflow',
    description: 'Write a failing test first, then the smallest fix; use for behavior changes and bug fixes.',
    when: ['test', 'bug', 'feature', 'regression', 'implement'],
    license: 'MIT',
    source: 'https://github.com/addyosmani/agent-skills',
    adaptedFrom: 'test-driven-development',
    body: [
      'Use red-green-refactor for behavior changes.',
      '1. Reproduce the missing behavior or bug with a failing test before editing production code.',
      '2. Run the test and confirm it fails for the expected reason, not a setup error.',
      '3. Make the smallest change that turns the test green; avoid unrelated refactors.',
      '4. Re-run the new test plus the nearest existing tests, then run the wider suite or lint.',
      '5. If a test cannot be added (pure docs/config), say so explicitly instead of claiming test coverage.',
    ].join('\n'),
  },
  debug_systematically: {
    name: 'debug-systematically',
    description: 'Find the root cause of failures from evidence instead of guessing; use when tests, builds, or behavior break.',
    when: ['debug', 'error', 'failure', 'broken', 'debugging', 'crash'],
    license: 'MIT',
    source: 'https://github.com/addyosmani/agent-skills',
    adaptedFrom: 'debugging-and-error-recovery',
    body: [
      'Stop adding features. Preserve the failing output and reproduce it with the narrowest command.',
      '1. State the expected vs actual behavior and the first error line with file and line number.',
      '2. Read the failing code path and data, not just the last stack frame.',
      '3. Form one falsifiable hypothesis, then test it with a log line, focused test, or inspection.',
      '4. Fix the root cause once in shared code; avoid special-casing the failing input.',
      '5. Re-run the reproduction and the surrounding test suite; report what was verified and what remains unknown.',
    ].join('\n'),
  },
  code_review_quality: {
    name: 'code-review-quality',
    description: 'Review a change across correctness, readability, architecture, security, and performance before merge.',
    when: ['review', 'diff', 'pull request', 'pr', 'quality', 'merge'],
    license: 'MIT',
    source: 'https://github.com/addyosmani/agent-skills',
    adaptedFrom: 'code-review-and-quality',
    body: [
      'Read the full diff and the code around it. Do not rely only on the patch.',
      'Check five axes: correctness (edge cases, callers, error paths), readability, architecture/fit, security, and performance.',
      'List concrete issues with file and line references and a failure scenario for each. Separate blockers from nits.',
      'Check that tests cover the changed behavior and that removed checks were not silently weakened.',
      'Approve when the change improves code health and follows project conventions; do not block on style preference alone.',
    ].join('\n'),
  },
  security_hardening: {
    name: 'security-hardening',
    description: 'Audit input handling, auth, uploads, storage, and dependencies for security issues before shipping.',
    when: ['security', 'auth', 'upload', 'input', 'vulnerability', 'hardening'],
    license: 'MIT',
    source: 'https://github.com/addyosmani/agent-skills',
    adaptedFrom: 'security-and-hardening',
    body: [
      'Treat every external input (HTTP body, query, headers, files, model/tool output) as untrusted.',
      'Identify trust boundaries first: validate type and size at entry, normalize paths, and reject traversal or symlink escapes.',
      'Check secrets: never log, return, or persist tokens; scrub environment variables passed to child processes.',
      'Verify auth on every route and action, defaults to deny for destructive operations, and confirmation gates for execution.',
      'Check output encoding for HTML/Markdown, SSRF guards for URLs, and dependency lockfiles for unexpected packages.',
      'Report findings with remediation and severity; do not claim security without naming the verified control.',
    ].join('\n'),
  },
  accessibility_audit: {
    name: 'accessibility-audit',
    description: 'Audit and fix WCAG 2.2 AA issues: keyboard access, focus, labels, contrast, live regions, dialogs.',
    when: ['accessibility', 'a11y', 'wcag', 'screen reader', 'keyboard', 'contrast'],
    license: 'MIT',
    source: 'https://github.com/addyosmani/agent-skills',
    adaptedFrom: 'accessibility-engineering',
    body: [
      'Check semantics first: landmarks, heading order, labels for every control, and alt text for meaningful images.',
      'Verify full keyboard operation: visible focus, logical tab order, Escape/close for dialogs, and focus return after closing.',
      'Check contrast for text, buttons, and status pills; do not rely on color alone to convey verdicts.',
      'Use aria-live sparingly for status/errors and ensure alerts use role="alert" or aria-live="polite".',
      'Respect prefers-reduced-motion and avoid motion-only feedback.',
      'Re-test the changed flow with keyboard only and report what was checked manually vs by tooling.',
    ].join('\n'),
  },
  docs_and_adrs: {
    name: 'docs-and-adrs',
    description: 'Keep docs, architecture decisions, and licensing notices in sync with code changes.',
    when: ['docs', 'documentation', 'adr', 'readme', 'decision'],
    license: 'MIT',
    source: 'https://github.com/addyosmani/agent-skills',
    adaptedFrom: 'documentation-and-adrs',
    body: [
      'Document decisions and constraints, not obvious code. Capture the why, alternatives, and consequences.',
      'After changing public behavior, routes, flags, schemas, or packaging, update README/ROADMAP/test scripts in the same change.',
      'For third-party code, skills, or assets, record source, license, and attribution in THIRD_PARTY_NOTICES.md.',
      'Check examples and version strings against the current version; remove stale claims rather than leaving drift.',
      'Prefer concise sections with exact file paths and commands that a new contributor can run.',
    ].join('\n'),
  },
  shipping_and_launch: {
    name: 'shipping-and-launch',
    description: 'Prepare releases with verification, packaging, rollback, privacy, and launch checks.',
    when: ['release', 'launch', 'ship', 'deploy', 'beta'],
    license: 'MIT',
    source: 'https://github.com/addyosmani/agent-skills',
    adaptedFrom: 'shipping-and-launch',
    body: [
      'Before shipping: run tests, lint, version checks, installer build/smoke, and browser smoke where applicable.',
      'Verify the artifact hash and update pinned hashes/docs; confirm no host paths, secrets, or untracked build files leak.',
      'Check privacy and licensing claims against the actual bundle; keep signing claims off until a certificate is live.',
      'Keep the release reversible: tag/commit before publish, document rollback, and note known limitations.',
      'Record post-launch checks and feedback triggers that would justify revisiting deferred decisions.',
    ].join('\n'),
  },
  ds_verify_loop: {
    name: 'ds-verify-loop',
    description: 'Pick a real check, run it, read the actual error, fix the root cause, and rerun until it passes.',
    when: ['verify', 'check', 'tests', 'typecheck', 'build', 'fix'],
    license: 'MIT',
    source: 'https://github.com/aicodeking/deepseek-stack',
    adaptedFrom: 'ds-verify-loop',
    body: [
      'Choose the narrowest real command that proves the change before editing; note its baseline result.',
      'Make the smallest edit, run the exact command, and read the first real error including file and line.',
      'State the root cause in one sentence from the output; if you cannot, inspect the failing code instead of guessing.',
      'Fix the cause rather than the symptom and rerun the same check.',
      'When the narrow check passes, run the wider suite/build once and paste the command plus final result.',
    ].join('\n'),
  },
  ds_context_reset: {
    name: 'ds-context-reset',
    description: 'Persist progress to a file and hand off to a fresh context when a long task gets stale.',
    when: ['progress', 'handoff', 'context', 'long task', 'reset'],
    license: 'MIT',
    source: 'https://github.com/aicodeking/deepseek-stack',
    adaptedFrom: 'ds-context-reset',
    body: [
      'Keep a concise progress file with Goal, Done (with proof commands/results), Next (exact first action), Open questions, and Key facts.',
      'Update it only after verified steps; record failed approaches with the reason.',
      'Watch for reset signals: repeated answers, forgotten facts, retrying failed fixes, or context over half full.',
      'Before resetting, leave the working tree in a known state and rewrite the progress file as a complete handoff.',
      'A fresh session should read the progress file, check recent git history, run the last acceptance check, then continue with Next.',
    ].join('\n'),
  },
  ds_review_loop: {
    name: 'ds-review-loop',
    description: 'Run an author and a fresh-context reviewer loop on the current change until both agree.',
    when: ['review loop', 'review', 'pr review', 'push back'],
    license: 'MIT',
    source: 'https://github.com/aicodeking/deepseek-stack',
    adaptedFrom: 'ds-review-loop',
    body: [
      'Scope the change and record the goal, out-of-scope list, and passing checks before review.',
      'Use a fresh-context reviewer that only reviews; include diff base, goal, and check results.',
      'Require structured findings: blocker (goal failure), should (real bug users hit), nit.',
      'Address blockers and shoulds with code or a justified disagreement, then rerun checks and re-review.',
      'Cap rounds (for example four); if still unresolved, report the disagreement and evidence instead of looping.',
    ].join('\n'),
  },
  ds_blast_radius: {
    name: 'ds-blast-radius',
    description: 'Find what a risky change could break outside its diff and prove key safety facts with real runs.',
    when: ['blast radius', 'risky change', 'regression', 'impact', 'refactor'],
    license: 'MIT',
    source: 'https://github.com/aicodeking/deepseek-stack',
    adaptedFrom: 'ds-blast-radius',
    body: [
      'Read the change and list the one or two facts the change is safe because of.',
      'Check callers, dynamic dispatch, async ordering, retries, serialized formats, and files other tools read.',
      'Grade each key fact by evidence: assertion < file/line citation < traced path < runnable check < live reproduction.',
      'When cheap, prove key facts with a small script or test against the real code.',
      'Report the facts, proof commands/results, breakage found, and what stayed unproven.',
    ].join('\n'),
  },
};

function list() { return Object.values(SKILLS).map((s) => ({ name: s.name, description: s.description })); }
function entries() { return Object.values(SKILLS); }
function get(name) { return SKILLS[name] || Object.values(SKILLS).find((s) => s.name === name) || null; }

module.exports = { SKILLS, list, entries, get };
