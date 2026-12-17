// src/re_board.js
// Wave 3C analyst workflow helpers: heuristic artifact relations, report diff,
// and the static static-triage playbook library. All deterministic/offline.
const PLAYBOOKS = [
  { id: 'static', title: 'Static triage (general)', description: 'General offline static-triage playbook for any case.', formats: null },
  { id: 'script', title: 'Script analysis', description: 'PowerShell / JS / VBScript / Batch / Shell / Python triage.', formats: ['PowerShell', 'JavaScript', 'VBScript', 'Batch', 'Shell', 'Python'] },
  { id: 'office', title: 'Office document', description: 'OOXML / OLE macro and embedded-object triage.', formats: ['OOXML', 'OLE'] },
  { id: 'apk', title: 'APK / DEX triage', description: 'Android package, manifest permissions, and DEX triage.', formats: ['APK', 'DEX'] },
  { id: 'firmware', title: 'Firmware / archive triage', description: 'ZIP/archive structure, embedded files, and extraction safety.', formats: ['ZIP'] },
];

function labels(list) { return (list || []).map((a) => '[' + a.label + ']'); }
function uniq(arr) { return [...new Set(arr)]; }
function lowerSet(arr) { return new Set((arr || []).map((x) => String(typeof x === 'string' ? x : (x && x.string) || '').toLowerCase()).filter(Boolean)); }
function intersectSet(a, b) { return [...a].filter((x) => b.has(x)).sort(); }

function netIndicators(a) {
  const ind = (a && a.indicators) || {};
  return uniq([].concat(ind.urls || [], ind.ips || [], ind.domains || []).map((x) => String(x).toLowerCase()).filter(Boolean));
}

function matchesPlaybook(pb, a) {
  if (!pb.formats) return true;
  if (a.format && pb.formats.includes(a.format)) return true;
  if (pb.id === 'office' && (a.findings || []).some((f) => /^(OOXML|OLE)-/.test(f.id))) return true;
  if (pb.id === 'apk' && (a.findings || []).some((f) => /^(APK|DEX)-/.test(f.id))) return true;
  if (pb.id === 'script' && (a.findings || []).some((f) => /^SCRIPT-/.test(f.id))) return true;
  if (pb.id === 'firmware' && (a.findings || []).some((f) => /^ARCHIVE-/.test(f.id))) return true;
  return false;
}

function playbookCatalog(report) {
  const arts = (report && report.artifacts) || [];
  return PLAYBOOKS.map((pb) => {
    const matching = arts.filter((a) => a.status === 'triaged' && matchesPlaybook(pb, a));
    return {
      id: pb.id, title: pb.title, description: pb.description,
      applicable: pb.id === 'static' ? arts.some((a) => a.status === 'triaged') : matching.length > 0,
      artifactCount: pb.id === 'static' ? arts.filter((a) => a.status === 'triaged').length : matching.length,
    };
  });
}

function playbookSteps(id, report) {
  const arts = ((report && report.artifacts) || []).filter((a) => a.status === 'triaged');
  if (id === 'static') return (report && report.nextSteps) || [];
  const pb = PLAYBOOKS.find((p) => p.id === id);
  if (!pb) return [];
  const matching = arts.filter((a) => matchesPlaybook(pb, a));
  const cites = labels(matching);
  const steps = [];
  if (!matching.length) {
    return [
      { id: id + '-no-match', title: 'No matching artifacts in this case', detail: 'Add and triage a ' + pb.title + ' artifact to use this playbook; the case currently has no matching format or findings.', citations: [] },
      { id: 'preserve', title: 'Preserve the evidence bundle', detail: 'Keep case.json, report.md, report.json, samples/, and triage/ unchanged; work on copies for further analysis.', citations: [] },
      { id: 'static', title: 'Run the general static-triage playbook', detail: 'Use the static playbook for the current artifacts and document any gaps explicitly.', citations: [] },
    ];
  }
  if (id === 'script') {
    steps.push({ id: 'script-decode', title: 'Decode obfuscation statically', detail: 'Decode Base64/encoded command blobs and review download cradle URLs and execution calls without running the script.', citations: cites });
    const persist = matching.filter((a) => (a.findings || []).some((f) => /PERSIST|DEFENDER|EXEC/.test(f.id)));
    if (persist.length) steps.push({ id: 'script-persist', title: 'Check persistence and defense-evasion commands', detail: 'Review scheduled-task, registry Run-key, startup, and Defender-exclusion commands; capture exact commands as evidence.', citations: labels(persist) });
    const net = matching.filter((a) => netIndicators(a).length);
    if (net.length) steps.push({ id: 'script-network', title: 'Extract and block network indicators', detail: 'Treat embedded URLs/domains/IPs as hostile; do not fetch them from the analysis host.', citations: labels(net) });
    steps.push({ id: 'script-reconstruct', title: 'Record the full script chain', detail: 'Document the entry point, decoded payloads, and dropped file paths; compare against known-good scripts.', citations: cites });
  } else if (id === 'office') {
    const macro = matching.filter((a) => (a.findings || []).some((f) => /MACRO/.test(f.id)));
    const external = matching.filter((a) => (a.findings || []).some((f) => /EXTERNAL/.test(f.id)));
    const embedded = matching.filter((a) => (a.findings || []).some((f) => /EMBEDDED|SUSPICIOUS/.test(f.id)));
    steps.push({ id: 'office-macro', title: 'Inspect macro projects and auto-open entry points', detail: 'Review vbaProject.bin / OLE macro indicators (AutoOpen, Document_Open, Shell, CreateObject) and extract macro streams only in an isolated environment.', citations: labels(macro.length ? macro : matching) });
    steps.push({ id: 'office-external', title: 'Check external template and relationship targets', detail: 'List remote template URLs and external OLE relationships; treat them as hostile and do not open the document online.', citations: labels(external.length ? external : matching) });
    steps.push({ id: 'office-embedded', title: 'Inspect embedded objects and dropped names', detail: 'Review embedded OLE/ActiveX objects and embedded executables/scripts; hash them and add as separate case artifacts for triage.', citations: labels(embedded.length ? embedded : matching) });
    steps.push({ id: 'office-provenance', title: 'Preserve document metadata and delivery context', detail: 'Record sender, filename, and delivery path as case notes; keep the original document unchanged as evidence.', citations: cites });
  } else if (id === 'apk') {
    const risky = matching.filter((a) => (a.findings || []).some((f) => /RISKY-PERMISSIONS|UNSIGNED/.test(f.id)));
    steps.push({ id: 'apk-manifest', title: 'Review package, permissions, and signing', detail: 'Check the package name, risky permissions (SMS, accessibility, install packages, device admin), and whether the APK is signed.', citations: labels(risky.length ? risky : matching) });
    steps.push({ id: 'apk-dex', title: 'Inventory DEX classes and strings', detail: 'Review DEX class/method/string counts and suspicious strings; decompile only in an isolated environment with a user-installed tool if needed.', citations: cites });
    steps.push({ id: 'apk-network', title: 'Extract C2 and exfiltration indicators', detail: 'Collect embedded URLs, domains, IPs, and hard-coded config values; do not contact them from the analysis host.', citations: cites });
    steps.push({ id: 'apk-dynamic', title: 'Escalate to an isolated Android sandbox', detail: 'If behavior is required, install only in a disposable emulator/sandbox with network monitoring; never on a personal device.', citations: cites });
  } else if (id === 'firmware') {
    const risky = matching.filter((a) => (a.findings || []).some((f) => /ARCHIVE-/.test(f.id)));
    steps.push({ id: 'archive-inventory', title: 'Inventory archive entries and hashes', detail: 'List entries, sizes, and compression methods; hash any extracted candidates before further triage.', citations: labels(risky.length ? risky : matching) });
    steps.push({ id: 'archive-safety', title: 'Check extraction hazards', detail: 'Look for zip-slip paths, encrypted entries, nested archives, and decompression-bomb ratios; extract only into a disposable directory.', citations: cites });
    steps.push({ id: 'archive-recurse', title: 'Add extracted files to the case', detail: 'Add extracted executables/scripts to the case as new artifacts and re-run static triage; keep the original archive unchanged.', citations: cites });
    steps.push({ id: 'archive-firmware', title: 'Identify firmware/container format', detail: 'If this is firmware, inspect headers/filesystems with a user-installed extraction tool in an isolated environment; do not flash devices.', citations: cites });
  }
  return steps;
}

function buildRelations(artifacts) {
  const rels = [];
  const seen = new Set();
  const add = (rel) => {
    const key = [rel.type, rel.source, rel.target, rel.basis].join('|');
    if (seen.has(key) || rels.length >= 50) return;
    seen.add(key);
    rels.push(Object.assign({ hypothesis: true, citations: ['[' + rel.source + ']', '[' + rel.target + ']'] }, rel));
  };
  const triaged = (artifacts || []).filter((a) => a && a.status === 'triaged');
  for (let i = 0; i < triaged.length; i++) {
    for (let j = i + 1; j < triaged.length; j++) {
      const a = triaged[i];
      const b = triaged[j];
      const netA = lowerSet(netIndicators(a));
      const netB = lowerSet(netIndicators(b));
      const sharedNet = intersectSet(netA, netB);
      if (sharedNet.length) {
        add({
          type: 'shared-infrastructure', source: a.label, target: b.label,
          confidence: sharedNet.length >= 2 ? 'medium' : 'low',
          basis: 'Shared network indicator(s): ' + sharedNet.slice(0, 3).join(', '),
        });
      }
      const indA = (a.indicators || {});
      const indB = (b.indicators || {});
      for (const [key, label] of [['paths', 'path'], ['registry', 'registry key']]) {
        const shared = intersectSet(lowerSet(indA[key]), lowerSet(indB[key]));
        if (shared.length) {
          add({
            type: 'shared-indicator', source: a.label, target: b.label, confidence: 'low',
            basis: 'Shared ' + label + ': ' + shared.slice(0, 2).join(', '),
          });
        }
      }
      const idsA = new Set((a.findings || []).map((f) => f.id));
      const idsB = new Set((b.findings || []).map((f) => f.id));
      const sharedFindings = intersectSet(idsA, idsB);
      const union = new Set([...idsA, ...idsB]).size;
      if (sharedFindings.length && (sharedFindings.length >= 2 || (union > 0 && sharedFindings.length / union >= 0.5))) {
        add({
          type: 'same-family-guess', source: a.label, target: b.label,
          confidence: sharedFindings.length >= 3 ? 'medium' : 'low',
          basis: 'Overlapping static findings: ' + sharedFindings.slice(0, 5).join(', '),
        });
      }
      // Directional references: one artifact mentions the other's name or hash, or contains it in an archive listing.
      for (const [src, dst] of [[a, b], [b, a]]) {
        const entries = Array.isArray(src.archiveEntries) ? src.archiveEntries : [];
        const dstName = String(dst.name || '').toLowerCase();
        if (dstName && entries.some((n) => String(n).toLowerCase() === dstName || String(n).toLowerCase().endsWith('/' + dstName))) {
          add({
            type: 'contains', source: src.label, target: dst.label, confidence: 'medium',
            basis: 'Archive entry matches the other artifact filename (' + dst.name + ')',
          });
          continue;
        }
        const hay = JSON.stringify([
          (src.indicators && src.indicators.suspicious) || [],
          (src.indicators && src.indicators.urls) || [],
          (src.findings || []).map((f) => f.evidence || ''),
        ]).toLowerCase();
        const sha = String((dst.hashes && dst.hashes.sha256) || '').toLowerCase();
        const md5 = String((dst.hashes && dst.hashes.md5) || '').toLowerCase();
        const byHash = (sha && sha.length >= 16 && hay.includes(sha.slice(0, 16))) || (md5 && md5.length >= 16 && hay.includes(md5));
        const byName = dstName && dstName.length >= 4 && hay.includes(dstName);
        if (byHash || byName) {
          add({
            type: 'references', source: src.label, target: dst.label, confidence: byHash ? 'medium' : 'low',
            basis: byHash ? 'Artifact text references the other artifact by hash' : 'Artifact text references the other artifact filename (' + dst.name + ')',
          });
        }
      }
    }
  }
  return rels;
}

function diffReports(prev, next) {
  if (!prev || !next) return { ok: false, error: 'both previous and current reports are required' };
  const summary = [];
  const pv = prev.verdict || {};
  const nv = next.verdict || {};
  const verdict = { from: { label: pv.label || null, score: pv.score == null ? null : pv.score }, to: { label: nv.label || null, score: nv.score == null ? null : nv.score } };
  if (verdict.from.label !== verdict.to.label || verdict.from.score !== verdict.to.score) {
    summary.push('Verdict changed from ' + verdict.from.label + ' (' + verdict.from.score + '/100) to ' + verdict.to.label + ' (' + verdict.to.score + '/100).');
  }
  const pArts = new Map((prev.artifacts || []).map((a) => [a.label, a]));
  const nArts = new Map((next.artifacts || []).map((a) => [a.label, a]));
  const artifacts = { added: [...nArts.keys()].filter((l) => !pArts.has(l)).sort(), removed: [...pArts.keys()].filter((l) => !nArts.has(l)).sort(), changed: [] };
  for (const [label, a] of nArts) {
    const old = pArts.get(label);
    if (!old) { summary.push('Artifact ' + label + ' added: ' + a.name + ' (' + (a.status === 'triaged' ? a.format + ', ' + a.score + '/100' : a.status) + ').'); continue; }
    const changes = [];
    if (old.status !== a.status) changes.push('status ' + old.status + ' -> ' + a.status);
    if (old.score !== a.score) changes.push('score ' + old.score + ' -> ' + a.score);
    if (old.verdict !== a.verdict) changes.push('verdict ' + old.verdict + ' -> ' + a.verdict);
    if (changes.length) { artifacts.changed.push({ label, name: a.name, changes }); summary.push('Artifact ' + label + ' changed: ' + changes.join('; ') + '.'); }
  }
  for (const l of artifacts.removed) summary.push('Artifact ' + l + ' removed.');
  const fkey = (f) => (f.label || '?') + ':' + f.id;
  const pFind = new Map((prev.findings || []).map((f) => [fkey(f), f]));
  const nFind = new Map((next.findings || []).map((f) => [fkey(f), f]));
  const findings = {
    added: [...nFind.values()].filter((f) => !pFind.has(fkey(f))).map((f) => ({ key: fkey(f), label: f.label, id: f.id, severity: f.severity, title: f.title })),
    removed: [...pFind.values()].filter((f) => !nFind.has(fkey(f))).map((f) => ({ key: fkey(f), label: f.label, id: f.id, severity: f.severity, title: f.title })),
  };
  for (const f of findings.added) summary.push('New finding [' + f.label + '] ' + String(f.severity || '').toUpperCase() + ' ' + f.id + ': ' + f.title + '.');
  for (const f of findings.removed) summary.push('Resolved/removed finding [' + f.label + '] ' + f.id + ': ' + f.title + '.');
  const attackKeys = (r) => new Set((r.attack || []).map((t) => t.techniqueId));
  const pAtk = attackKeys(prev); const nAtk = attackKeys(next);
  const attack = { added: [...nAtk].filter((x) => !pAtk.has(x)).sort(), removed: [...pAtk].filter((x) => !nAtk.has(x)).sort() };
  const relKeys = (r) => new Set((r.relations || []).map((x) => [x.type, x.source, x.target].join('|')));
  const pRel = relKeys(prev); const nRel = relKeys(next);
  const relations = { added: [...nRel].filter((x) => !pRel.has(x)).sort(), removed: [...pRel].filter((x) => !nRel.has(x)).sort() };
  const prevTools = new Set(((prev.disclosure || {}).externalTools || []).map((x) => x.analyzer));
  const nextTools = new Set(((next.disclosure || {}).externalTools || []).map((x) => x.analyzer));
  const disclosure = { externalToolsAdded: [...nextTools].filter((x) => !prevTools.has(x)).sort() };
  for (const t of disclosure.externalToolsAdded) summary.push('External analyzer added to disclosure: ' + t + '.');
  if (summary.length === 0) summary.push('No material changes between the previous and current report.');
  return { ok: true, changed: summary.length > 0 && summary[0] !== 'No material changes between the previous and current report.', summary, verdict, artifacts, findings, attack, relations, disclosure };
}

module.exports = { PLAYBOOKS, playbookCatalog, playbookSteps, buildRelations, diffReports };
