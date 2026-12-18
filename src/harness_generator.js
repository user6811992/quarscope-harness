// src/harness_generator.js
// Harness specification generator — reads a harness spec JSON and generates
// the module scaffold, tool definitions, and configuration files.
// 
// Usage: node src/harness_generator.js <spec-file.json>
//       node src/harness_generator.js --template <template-name>

const fs = require('fs');
const path = require('path');

// === Default harness spec schema ===
const DEFAULT_SCHEMA = {
  metadata: { title: 'string', version: 'string', description: 'string' },
  agent: { name: 'string', description: 'string', model: 'string', temperature: 0.3, maxTokens: 1000, systemPrompt: 'string' },
  tools: [
    { name: 'string', description: 'string', parameters: { type: 'object', properties: [] }, returns: { type: 'object' } }
  ],
  session: { maxHistory: 50, memoryEnabled: true, memoryType: 'sqlite', autoBrief: true, goalTracking: true },
  safety: { sandboxEnabled: true, maxSteps: 50, approvedTools: [], deniedTools: [], admissionGate: true, policyFile: 'charter.md' },
  output: { markdown: true, codeHighlighting: true, thinkingBlocks: true, citations: true, format: 'markdown' }
};

// === Parse spec file (JSON only, no yaml dependency) ===
function parseSpecFile(specPath) {
  let specContent = '';
  try {
    specContent = fs.readFileSync(specPath, 'utf8');
  } catch (e) {
    console.error(`❌ Could not read spec file: ${specPath}`);
    return null;
  }

  let spec;
  try {
    spec = JSON.parse(specContent);
  } catch (e) {
    console.error(`❌ Could not parse spec file (not valid JSON): ${specPath}`);
    return null;
  }

  return spec;
}

// === Generate a harness module scaffold from a spec ===
function generateScaffold(specPath) {
  const spec = parseSpecFile(specPath);
  if (!spec) return false;

  // Derive output directory from spec name
  const specName = path.basename(specPath, path.extname(specPath));
  const outputDir = path.join(process.cwd(), 'generated', specName);

  try {
    fs.mkdirSync(outputDir, { recursive: true });
  } catch (e) {
    console.error(`❌ Could not create output directory: ${outputDir}`);
    return false;
  }

  // 1. Generate tool definitions
  if (spec.tools && spec.tools.length > 0) {
    const toolDefs = spec.tools.map((tool, i) => {
      const params = tool.parameters || { type: 'object', properties: [] };
      const returns = tool.returns || { type: 'object', properties: {} };
      return `// Tool: ${tool.name}\n// ${tool.description || ''}\nmodule.exports.${tool.name} = async (params) => {\n  // ${tool.description || 'Tool implementation'}\n  // Parameters: ${JSON.stringify(params.properties || [], null, 2)}\n  // Returns template: ${JSON.stringify(returns, null, 2)}\n  throw new Error('Implement ${tool.name} tool');\n};`;
    });

    fs.writeFileSync(path.join(outputDir, 'tools.js'), toolDefs.join('\n\n'));
    console.log(`✅ Generated tools scaffold: ${outputDir}/tools.js`);
  }

  // 2. Generate harness config
  const config = {
    metadata: spec.metadata || DEFAULT_SCHEMA.metadata,
    agent: spec.agent || DEFAULT_SCHEMA.agent,
    safety: spec.safety || { sandboxEnabled: true, maxSteps: 50 },
    output: spec.output || { markdown: true }
  };

  fs.writeFileSync(path.join(outputDir, 'config.json'), JSON.stringify(config, null, 2));
  console.log(`✅ Generated harness config: ${outputDir}/config.json`);

  // 3. Generate session template
  const session = spec.session || DEFAULT_SCHEMA.session;
  const sessionTemp = `// Session configuration for ${spec.agent?.name || 'unnamed-agent'}\nconst sessionConfig = {\n  maxHistory: ${session.maxHistory || 50},\n  memoryEnabled: ${session.memoryEnabled !== false},\n  memoryType: '${session.memoryType || 'sqlite'}'\n};\nmodule.exports = sessionConfig;`;

  fs.writeFileSync(path.join(outputDir, 'session-config.js'), sessionTemp);
  console.log(`✅ Generated session config: ${outputDir}/session-config.js`);

  console.log(`\n📁 Harness scaffold generated at: ${outputDir}`);
  return true;
}

// === Generate from built-in template ===
function generateFromTemplate(templateName) {
  const templates = {
    research: {
      title: 'Research Assistant',
      version: '1.0.0',
      description: 'Harness for research assistant agent',
      agent: { name: 'research-assistant', model: 'gpt-4o-mini', temperature: 0.3, maxTokens: 1000, systemPrompt: 'You are a research assistant. Help the user research their topic, gather relevant information from available tools, and synthesize a clear, well-structured report. Cite your sources.' },
      tools: [
        {
          name: 'web_search',
          description: 'Search the web for information about a topic',
          parameters: { type: 'object', properties: { query: { type: 'string' }, maxResults: { type: 'integer', description: 'Maximum number of results', default: 5 } }, required: ['query'] },
          returns: { type: 'object', properties: { results: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' }, snippet: { type: 'string' } } } } } }
        },
        {
          name: 'memory_search',
          description: 'Search the agent\'s memory for relevant prior knowledge',
          parameters: { type: 'object', properties: { query: { type: 'string' }, scope: { type: 'string', default: 'personal' } }, required: ['query'] },
          returns: { type: 'object', properties: { memories: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, source: { type: 'string' } } } } } }
        }
      ],
      session: { maxHistory: 50, memoryEnabled: true, memoryType: 'sqlite', autoBrief: true, goalTracking: true },
      safety: { sandboxEnabled: true, maxSteps: 50, approvedTools: ['web_search', 'memory_search'], deniedTools: [], admissionGate: true, policyFile: 'charter.md' },
      output: { markdown: true, codeHighlighting: true, thinkingBlocks: true, citations: true, format: 'markdown' }
    }
  };

  const t = templates[templateName];
  if (!t) {
    console.error(`❌ Unknown template: ${templateName}. Available: ${Object.keys(templates).join(', ')}`);
    return false;
  }

  // Write the spec file
  const specPath = path.join(process.cwd(), `${templateName}-harness-spec.json`);
  fs.writeFileSync(specPath, JSON.stringify(t, null, 2));
  console.log(`✅ Template spec written: ${specPath}`);

  // Generate scaffold from the just-written spec
  return generateScaffold(specPath);
}

// === CLI entry point ===
if (require.main === module) {
const args = process.argv.slice(2);

if (args.includes('--template')) {
  const idx = args.indexOf('--template');
  const templateName = args[idx + 1];
  if (generateFromTemplate(templateName)) {
    console.log('\n🚀 Template-generated harness ready for use.\nEdit the generated files and integrate into your harness.');
  } else { process.exitCode = 1; }
} else if (args.length > 0) {
  const success = generateScaffold(args[0]);
  if (success) {
    console.log('\n🚀 Harness scaffold generated successfully.\nEdit the generated files and integrate into your harness.');
  } else { process.exitCode = 1; }
} else {
  console.log('Usage:');
  console.log('  node src/harness_generator.js <spec-file.json>    — Generate scaffold from spec JSON');
  console.log('  node src/harness_generator.js --template <name>  — Generate from built-in template');
  console.log('\nBuilt-in templates:');
  console.log('  research  — Research assistant harness with web_search and memory_search tools');
}

}

// Export for programmatic use
module.exports = { generateScaffold, generateFromTemplate, DEFAULT_SCHEMA };