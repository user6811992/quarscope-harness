const { test } = require('node:test');
const assert = require('node:assert');
const registry = require('../src/model_registry');

test('model_registry: export spec is versioned and omits local paths', () => {
  const spec = registry.exportCatalog({
    total: 1,
    unique: 1,
    duplicated: 0,
    byProvider: { ollama: 1 },
    models: [{
      name: 'llama3',
      provider: 'ollama',
      providers: ['ollama'],
      path: 'C:\\Users\\someone\\.ollama\\models\\blob',
      sizeGB: 4.7,
      type: 'gguf',
      split: false,
      bridged: false,
    }],
  });
  assert.equal(spec.schema, 'quarscope.model-registry/1');
  assert.equal(spec.totals.models, 1);
  assert.equal(spec.models[0].name, 'llama3');
  assert.equal(spec.models[0].path, undefined);
  assert.ok(!JSON.stringify(spec).includes('Users'));
});

test('model_registry: export tool is registered', () => {
  assert.ok(registry.tools().some((t) => t.name === 'model_registry_export'));
});
