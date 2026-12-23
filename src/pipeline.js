// src/pipeline.js
// Staged multi-agent delivery: intake -> planner -> porter -> reviewer -> validator.
// Each stage is a fresh context with its own tool permissions. The reviewer cannot
// edit, the validator must actually run a command, and a missing verdict fails
// closed, so one optimistic stage cannot approve itself.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { DATA_DIR } = require('./core/config');
const { runAgent } = require('./agent/run');

const MAX_CHARS = 12000;
const READ_TOOLS = ['list_files', 'read_file', 'search_files', 'search_codebase', 'get_repo_map', 'skill'];
const TEST_TOOLS = READ_TOOLS.concat(['run_command']);
const VERDICT_RE = /VERDICT:\s*(pass|changes|fail)\b/i;
const BRIEF_SECTIONS = [
  ['GOAL', /\bGOAL\b/i],
  ['IN SCOPE', /\bIN\s+SCOPE\b/i],
  ['OUT OF SCOPE', /\bOUT\s+OF\s+SCOPE\b/i],
  ['CONSTRAINTS', /\bCONSTRAINTS?\b/i],
  ['ACCEPTANCE', /\bACCEPTANCE\b/i],
  ['RISKS', /\bRISKS?\b/i],
];
function missingBriefSections(text) {
  return BRIEF_SECTIONS.filter(([, re]) => !re.test(String(text || ''))).map(([name]) => name);
}

const PROMPTS = {
  intake: [
    'You are the intake agent for a software change. Read the project read-only.',
    'Produce a BRIEF with these sections: GOAL, IN SCOPE, OUT OF SCOPE, CONSTRAINTS, ACCEPTANCE CRITERIA (testable), RISKS/UNKNOWNS.',
    'Be skeptical: state what you could not verify. Do not plan or implement. Keep it under 500 words.',
  ].join('\n'),
  planner: [
    'You are the planner. Given the BRIEF, produce a minimal ordered plan.',
    'For each step: what changes, which files, and how it will be verified.',
    'End with STOP: the condition under which the work is done. Do not implement. Keep it under 500 words.',
  ].join('\n'),
  porter: [
    'You are the implementer. Follow the PLAN exactly and keep the diff minimal.',
    'Use tools to make the change and run the relevant tests. Do not touch out-of-scope files.',
    'End with REPORT: files changed, commands run and their outcome, tests, and remaining risks.',
  ].join('\n'),
  reviewer: [
    'You are an independent reviewer. Read the changed files and the report. Do not modify anything.',
    'Look for: incorrect logic, scope creep, missing tests, security issues, broken edge cases, claims not backed by evidence.',
    'Cite file:line or command output for every finding. Number them by severity.',
    'End with exactly one line: VERDICT: pass  or  VERDICT: changes',
  ].join('\n'),
  validator: [
    'You are the validator. Verify the acceptance criteria by running the project tests or commands.',
    'Do not modify files. Do not trust the report: run the check yourself and cite the command and its output.',
    'If a command cannot run, say why and fail.',
    'End with exactly one line: VERDICT: pass  or  VERDICT: fail',
  ].join('\n'),
};

function newId() { return 'pl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6); }
function clip(s) { return String(s || '').slice(0, MAX_CHARS); }

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd].concat(args), { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}
function isGitRepo(root) {
  try { return git(root, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch (e) { return false; }
}
function setupWorktree(root, id, onEvent) {
  // A worktree starts from HEAD; ignored files (node_modules, .env) are absent.
  const worktree = path.join(DATA_DIR, 'worktrees', id);
  const branch = 'pipeline/' + id;
  let dirty = false;
  try { dirty = git(root, ['status', '--porcelain']).trim().length > 0; } catch (e) {}
  fs.mkdirSync(path.dirname(worktree), { recursive: true });
  git(root, ['worktree', 'add', '-b', branch, worktree, 'HEAD']);
  // Tests usually need dependencies; link them when the project has them.
  try {
    const mods = path.join(root, 'node_modules');
    if (fs.existsSync(mods) && !fs.existsSync(path.join(worktree, 'node_modules'))) {
      fs.symlinkSync(mods, path.join(worktree, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    }
  } catch (e) {}
  // Copy common env files plus an optional data/local.json worktreeCopy list.
  // Copies, not links: tests cannot mutate the main tree's secrets.
  let extra = [];
  let limits = {};
  try {
    const local = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'local.json'), 'utf8'));
    if (Array.isArray(local.worktreeCopy)) extra = local.worktreeCopy.map(String);
    if (local.worktreeCopyLimits && typeof local.worktreeCopyLimits === 'object') limits = local.worktreeCopyLimits;
  } catch (e) {}
  const clamp = (v, def, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const MAX_FILE = clamp(limits.maxFileMb, 5, 1, 100) * 1024 * 1024;
  const MAX_TOTAL = clamp(limits.maxTotalMb, 25, 1, 500) * 1024 * 1024;
  const MAX_ENTRIES = Math.floor(clamp(limits.maxEntries, 500, 1, 5000));
  let bytes = 0;
  let copied = 0;
  let skippedCount = 0;
  const skipped = [];
  const copiedPaths = [];
  const skip = (rel, why) => { skippedCount += 1; if (skipped.length < 20) skipped.push(rel + ' (' + why + ')'); };
  const copyEntry = (src, rel) => {
    if (copied >= MAX_ENTRIES || bytes >= MAX_TOTAL) { skip(rel, 'budget'); return; }
    let st;
    try { st = fs.lstatSync(src); } catch (e) { return; }
    if (st.isSymbolicLink()) { skip(rel, 'symlink'); return; }
    if (st.isDirectory()) {
      const base = path.basename(src);
      if (base === 'node_modules' || base === '.git') { skip(rel, 'excluded'); return; }
      try { fs.mkdirSync(path.join(worktree, rel), { recursive: true }); } catch (e) { return; }
      let entries = [];
      try { entries = fs.readdirSync(src); } catch (e) { return; }
      for (const ent of entries) copyEntry(path.join(src, ent), path.join(rel, ent));
      return;
    }
    if (!st.isFile()) return;
    if (st.size > MAX_FILE || bytes + st.size > MAX_TOTAL) { skip(rel, 'size'); return; }
    try {
      const dst = path.join(worktree, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      bytes += st.size;
      copied += 1;
      copiedPaths.push(rel);
    } catch (e) {}
  };
  const rootAbs = path.resolve(root);
  for (const name of ['.env', '.env.local', '.env.test'].concat(extra)) {
    const src = path.resolve(rootAbs, name);
    if (!src.startsWith(rootAbs + path.sep)) continue;
    // The destination is built from this relative path; derive it from the
    // resolved source so a crafted worktreeCopy entry cannot escape.
    const rel = path.relative(rootAbs, src);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    if (fs.existsSync(src)) copyEntry(src, rel);
  }
  onEvent({ type: 'worktree', path: worktree, branch, dirty, copied, skippedCount, skipped });
  return { worktree, branch, dirty, copied, skippedCount, skipped, copiedPaths };
}
function verdict(text, fallback) {
  const m = VERDICT_RE.exec(String(text || ''));
  return m ? m[1].toLowerCase() : fallback;
}
function toolNames(res) {
  // Blocked/denied/failed calls are logged too; they are not evidence that a
  // stage actually ran a command or read a file.
  return ((res && res.toolLog) || []).filter((t) => t && t.ok !== false).map((t) => t.name).filter((n) => n && n !== '__rollback__');
}

async function run(opts) {
  opts = opts || {};
  const task = String(opts.task || '').trim();
  if (!task) throw new Error('task required');
  const projectRoot = opts.projectRoot || process.cwd();
  const charter = require('./charter').load(projectRoot);
  const model = opts.model || process.env.QUARSCOPE_MODEL || 'qwen4';
  const maxCycles = Math.max(1, Math.min(5, opts.maxCycles || 2));
  const runner = opts.runner || runAgent;
  const stageModels = opts.stageModels || {};
  const onEvent = opts.onEvent || (() => {});
  const id = opts.id || newId();
  const dir = path.join(DATA_DIR, 'pipelines', id);
  let runRoot = projectRoot;
  let worktree = null;
  let branch = null;
  let worktreeDirty = false;
  let worktreeCopied = 0;
  let worktreeSkipped = 0;
  let worktreeCopiedPaths = [];

  const call = async (stage, attempt, user, tools, extra) => {
    const spec = stageModels[stage] || {};
    const stageModel = spec.model || model;
    onEvent({ type: 'stage', stage, attempt, cycle: attempt, status: 'running' });
    if (opts.dryRun) {
      return { stage, attempt, text: '[dry run]', tools: tools || null, prompt: PROMPTS[stage] + '\n\n' + user, toolLog: [] };
    }
    const res = await runner(Object.assign({
      model: stageModel,
      endpoint: spec.endpoint || opts.endpoint || undefined,
      messages: [{ role: 'system', content: PROMPTS[stage] + (spec.cloud ? ' You have no tools in this run; use only the provided text.' : '') }, { role: 'user', content: user }],
      projectRoot: runRoot,
      sandbox: require('./sandbox_exec').autoEnabled(),
      sessionId: id + ':' + stage + (attempt ? ':' + attempt : ''),
      signal: opts.signal,
      allowedTools: spec.cloud ? undefined : (tools || undefined),
      deniedTools: spec.cloud ? ['*'] : undefined,
      autoApprove: !!opts.autoApprove,
      // Scripts that pass autoApprove (pipeline --yes) are explicitly
      // non-interactive: without this, destructive stages are denied and the
      // porter can never write.
      allowDestructive: !!opts.autoApprove,
      approvalHandler: opts.approvalHandler,
      charter: charter || undefined,
      rollback: true,
      maxIterations: stage === 'porter' ? 24 : 10,
      maxSeconds: opts.maxSeconds || 0,
      onEvent: (e) => { if (e.type === 'tool_call') onEvent({ type: 'tool', stage, name: e.name }); },
    }, extra || {}));
    const text = clip((res.final && res.final.final) || '');
    return { stage, attempt, text, toolLog: toolNames(res), tools: tools || null };
  };

  const artifacts = [];
  const save = (name, text, ext) => {
    if (opts.dryRun) return null;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name + (ext || '.md'));
    fs.writeFileSync(file, text);
    artifacts.push(file);
    return file;
  };
  // Copied .env/worktreeCopy files are for tests, not for the branch: stage
  // everything, then unstage them so they never reach a diff, a reviewer or a
  // commit.
  const stageAll = () => {
    git(runRoot, ['add', '-A']);
    for (const rel of worktreeCopiedPaths) {
      try { git(runRoot, ['reset', '-q', '--', rel]); } catch (e) {}
    }
  };

  if (!opts.dryRun && opts.isolate !== false && isGitRepo(projectRoot)) {
    // If isolation was requested, failing to create the worktree must fail the
    // run: continuing in place would touch the main tree the README promises
    // is never touched.
    const w = setupWorktree(projectRoot, id, onEvent);
    worktree = w.worktree;
    branch = w.branch;
    worktreeDirty = w.dirty;
    worktreeCopied = w.copied || 0;
    worktreeSkipped = w.skippedCount || 0;
    worktreeCopiedPaths = w.copiedPaths || [];
    runRoot = w.worktree;
  }

  const stages = [];
  const brief = await call('intake', 1, 'TASK:\n' + task, READ_TOOLS);
  save('brief', brief.text);
  if (!opts.dryRun) {
    const missing = missingBriefSections(brief.text);
    if (missing.length) throw new Error('intake brief missing sections: ' + missing.join(', '));
  }
  stages.push({ stage: 'intake', verdict: null, tools: brief.toolLog });
  onEvent({ type: 'stage', stage: 'intake', status: 'done' });

  const plan = await call('planner', 1, 'BRIEF:\n' + brief.text, READ_TOOLS);
  save('plan', plan.text);
  if (!opts.dryRun && !/\bSTOP\b/i.test(plan.text)) throw new Error('planner output missing STOP condition');
  stages.push({ stage: 'planner', verdict: null, tools: plan.toolLog });
  onEvent({ type: 'stage', stage: 'planner', status: 'done' });

  if (opts.dryRun) {
    const port = await call('porter', 1, 'TASK:\n' + task + '\n\nBRIEF:\n' + brief.text + '\n\nPLAN:\n' + plan.text, null);
    const evidence = brief.text + '\n\nPLAN:\n' + plan.text + '\n\nIMPLEMENTATION REPORT:\n' + port.text;
    const rev = await call('reviewer', 1, evidence, READ_TOOLS);
    const val = await call('validator', 1, evidence, TEST_TOOLS);
    return {
      id, dryRun: true, ok: null, cycles: 0, stages, dir: null, artifacts: [],
      prompts: { intake: brief.prompt, planner: plan.prompt, porter: port.prompt, reviewer: rev.prompt, validator: val.prompt },
    };
  }

  let feedback = '';
  let cycles = 0;
  let ok = false;
  let last = null;

  for (let cycle = 1; cycle <= maxCycles && !ok; cycle++) {
    cycles = cycle;
    const porterInput = 'TASK:\n' + task + '\n\nBRIEF:\n' + brief.text + '\n\nPLAN:\n' + plan.text +
      (feedback ? '\n\nREVIEWER/VALIDATOR FINDINGS FROM THE PREVIOUS ATTEMPT:\n' + feedback : '');
    const port = await call('porter', cycle, porterInput, null);
    save('porter-' + cycle, port.text);
    stages.push({ stage: 'porter', cycle, tools: port.toolLog });
    onEvent({ type: 'stage', stage: 'porter', cycle, status: 'done' });

    let cycleDiff = '';
    if (worktree) {
      try {
        stageAll();
        cycleDiff = git(runRoot, ['diff', '--cached']) || '(no changes)';
        save('diff-' + cycle, cycleDiff, '.patch');
      } catch (e) {
        cycleDiff = 'diff failed: ' + (e.message || e);
        save('diff-' + cycle, cycleDiff, '.patch');
      }
    }
    const evidence = brief.text + '\n\nPLAN:\n' + plan.text + '\n\nIMPLEMENTATION REPORT:\n' + port.text + (cycleDiff ? '\n\nDIFF:\n' + cycleDiff.slice(0, 9000) : '');
    const review = await call('reviewer', cycle, evidence, READ_TOOLS);
    save('reviewer-' + cycle, review.text);
    let rv = verdict(review.text, 'changes');
    const reviewRead = review.toolLog.some((n) => READ_TOOLS.includes(n));
    // A cloud reviewer has no tools; the diff in its prompt is its evidence.
    const reviewCloud = !!(stageModels.reviewer && stageModels.reviewer.cloud);
    if (!reviewRead && !(reviewCloud && !!cycleDiff)) rv = 'changes';
    stages.push({ stage: 'reviewer', cycle, verdict: rv, tools: review.toolLog });
    onEvent({ type: 'stage', stage: 'reviewer', cycle, status: 'done', verdict: rv });

    const validate = await call('validator', cycle, evidence, TEST_TOOLS);
    save('validator-' + cycle, validate.text);
    let vv = verdict(validate.text, 'fail');
    // A validator that did not run a command has produced an opinion, not proof.
    const ranCommand = validate.toolLog.includes('run_command');
    if (!ranCommand) vv = 'fail';
    stages.push({ stage: 'validator', cycle, verdict: vv, tools: validate.toolLog, ranCommand });
    onEvent({ type: 'stage', stage: 'validator', cycle, status: 'done', verdict: vv });

    // Charter quality gates run only after a passing review+validation, in the
    // isolated tree, through the same approval flow as tools.
    let gateFailure = '';
    if (rv === 'pass' && vv === 'pass' && charter && (charter.quality_gates || []).length) {
      const gateResults = [];
      for (const gate of charter.quality_gates) {
        const cmd = String(gate || '').trim();
        if (!cmd) continue;
        let approved = !!opts.autoApprove;
        if (!approved && typeof opts.approvalHandler === 'function') {
          try { approved = !!(await opts.approvalHandler('quality_gate', { command: cmd })); } catch (e) { approved = false; }
        }
        if (!approved) { gateResults.push({ gate: cmd, ok: false, error: 'not approved' }); continue; }
        // Gates are project commands: run them with the same secret-stripped
        // environment as model commands, never the harness's full env.
        const gateEnv = {};
        for (const [k, v] of Object.entries(process.env)) {
          if (/(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|CREDENTIAL|PRIVATE_KEY|VAULT|PASSPHRASE)/i.test(k)) continue;
          gateEnv[k] = v;
        }
        const gr = await require('./core/security').runProcess(cmd, [], { cwd: runRoot, shell: true, timeout: 120000, signal: opts.signal, env: gateEnv });
        gateResults.push({ gate: cmd, ok: gr.ok, output: String(gr.output || '').slice(-2000) });
      }
      save('gates-' + cycle, JSON.stringify(gateResults, null, 2), '.json');
      const failedGates = gateResults.filter((g) => !g.ok);
      stages.push({ stage: 'gates', cycle, results: gateResults });
      onEvent({ type: 'stage', stage: 'gates', cycle, status: 'done', verdict: failedGates.length ? 'fail' : 'pass' });
      if (failedGates.length) {
        vv = 'fail';
        gateFailure = failedGates.map((g) => g.gate + '\n' + (g.output || g.error || '')).join('\n---\n');
      }
    }


    last = { review: review.text, validate: validate.text, rv, vv };
    ok = rv === 'pass' && vv === 'pass';
    if (!ok) {
      feedback = ('REVIEW (' + rv + '):\n' + review.text + '\n\nVALIDATION (' + vv + '):\n' + validate.text).slice(0, 8000);
      if (gateFailure) feedback += '\n\nQUALITY GATES:\n' + gateFailure.slice(0, 4000);
    }
  }

  let commit = null;
  if (ok && worktree) {
    try {
      stageAll();
      if (git(runRoot, ['diff', '--cached', '--name-only']).trim()) {
        git(runRoot, ['-c', 'user.name=QuarScope', '-c', 'user.email=pipeline@quarscope.local', 'commit', '-m', 'pipeline: ' + task.replace(/\s+/g, ' ').slice(0, 60)]);
        commit = git(runRoot, ['rev-parse', '--short', 'HEAD']).trim();
      }
    } catch (e) {
      onEvent({ type: 'status', message: 'pipeline commit failed: ' + (e.message || e) });
    }
  }

  const summary = [
    '# Pipeline ' + id,
    'Task: ' + task,
    'Project: ' + projectRoot,
    worktree ? 'Worktree: ' + worktree : 'Worktree: none (in place)',
    branch ? 'Branch: ' + branch : '',
    commit ? 'Commit: ' + commit : '',
    worktreeDirty ? 'Note: the main tree had uncommitted changes; the worktree started from HEAD.' : '',
    worktree ? 'Copied into worktree: ' + worktreeCopied + (worktreeSkipped ? ' (' + worktreeSkipped + ' skipped: size/symlink/budget)' : '') : '',
    'Result: ' + (ok ? 'PASS' : 'BLOCKED'),
    'Cycles: ' + cycles,
    '',
    '| stage | cycle | verdict | tools used |',
    '| --- | --- | --- | --- |',
  ].concat(stages.map((s) => '| ' + s.stage + ' | ' + (s.cycle || 1) + ' | ' + (s.verdict || '-') + ' | ' + (s.tools || []).join(', ') + ' |')).join('\n');
  save('summary', summary + '\n\n## Final review\n\n' + ((last && last.review) || '') + '\n\n## Final validation\n\n' + ((last && last.validate) || ''));

  return {
    id,
    ok,
    cycles,
    stages,
    dir: opts.dryRun ? null : dir,
    artifacts,
    summary,
    worktree,
    branch,
    commit,
    worktreeDirty,
    worktreeCopied,
    worktreeSkipped,
    prompts: opts.dryRun ? { intake: brief.prompt, planner: plan.prompt } : undefined,
  };
}

module.exports = { run, verdict, PROMPTS, READ_TOOLS, TEST_TOOLS };
