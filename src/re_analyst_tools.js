// Read-only tools for the QuarScope RE analyst chat. These wrappers expose the
// existing case workspace/API to the agent without enabling writes, triage,
// report builds, exports, or external analyzers. Every handler is offline and
// reads only stored case data.
const re = require('./re_cases');

const TOOLS = [
  {
    name: 're_analyst_case',
    description: 'Read a case manifest: name, status, artifacts, notes and report metadata. No host paths.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 're_analyst_artifact',
    description: 'Read one artifact with its triage evidence bundle and Markdown report. Does not execute the sample.',
    inputSchema: {
      type: 'object',
      properties: { artifactId: { type: 'string', description: 'Artifact id or label, e.g. A1' } },
      required: ['artifactId'],
    },
  },
  {
    name: 're_analyst_timeline',
    description: 'Read the case timeline (created, artifacts, notes, reports).',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 're_analyst_report',
    description: 'Read the built verdict-first cited report (Markdown + JSON). Does not build or modify it.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 're_analyst_board',
    description: 'Read artifact summaries, counts, heuristic relations, playbook catalog and report metadata.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 're_analyst_playbook',
    description: 'Read a selected triage playbook and a read-only analyst prompt for the case.',
    inputSchema: {
      type: 'object',
      properties: { playbook: { type: 'string', enum: ['static', 'script', 'office', 'apk', 'firmware'] } },
      required: [],
    },
  },
  {
    name: 're_analyst_verify',
    description: 'Verify the report hash, evidence bundles, sample hashes and citation/ledger coverage.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
];

function invoke(name, args, ctx) {
  args = args || {};
  // The active case comes only from trusted route context; model-supplied
  // args.caseId must never select a different case.
  if (args.caseId !== undefined && ctx && ctx.caseId !== undefined && String(args.caseId) !== String(ctx.caseId)) {
    return { ok: false, error: 'caseId override is not allowed; only the active case can be read' };
  }
  const caseId = String((ctx && ctx.caseId) || args.caseId || '');
  if (!caseId) return { ok: false, error: 'caseId is required' };
  switch (name) {
    case 're_analyst_case': return re.getCase(caseId);
    case 're_analyst_artifact': return re.getArtifact(caseId, args.artifactId);
    case 're_analyst_timeline': return re.timeline(caseId);
    case 're_analyst_report': return re.getReport(caseId);
    case 're_analyst_board': return re.board(caseId);
    case 're_analyst_playbook': return re.playbook(caseId, { playbook: args.playbook });
    case 're_analyst_verify': return re.verifyCase(caseId);
    default: return { ok: false, error: 'unknown re_analyst tool: ' + name };
  }
}

module.exports = { TOOLS, invoke };