// src/skill_auto.js
// Auto-create skills from completed agent runs.
const db = require('./storage/db');

function buildAutoSkillCode(toolLog) {
  const tools = toolLog.map((t) => t && t.name).filter(Boolean);
  return '// Auto-generated skill\n// Tools used: ' + tools.join(', ') + '\n' +
    'async function run(ctx) {\n' +
    '  return { ok: false, error: "Auto-generated skill is a placeholder. Implement the workflow before relying on it." };\n' +
    '}\nmodule.exports = { run };\n';
}

function autoCreateSkill(name, toolLog, description) {
  if (!toolLog || toolLog.length === 0) return null;
  const code = buildAutoSkillCode(toolLog);
  const skillName = name || ('auto_' + Date.now());
  try {
    db.get().prepare('INSERT OR REPLACE INTO skills (name, description, code, created, updated) VALUES (?,?,?,?,?)')
      .run(skillName, description || 'Auto-generated from agent run', code, new Date().toISOString(), new Date().toISOString());
  } catch (e) {}
  return skillName;
}

module.exports = { autoCreateSkill, buildAutoSkillCode };
