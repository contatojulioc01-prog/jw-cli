const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const { findPm2StartSuggestion } = require('../src/commands/init');

test('findPm2StartSuggestion: detecta server.js dentro de subpasta dist/', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-pm2-dist-'));
  try {
    await fs.mkdir(path.join(root, 'dist'), { recursive: true });
    await fs.writeFile(path.join(root, 'dist', 'server.js'), 'console.log("running");');

    const suggestion = await findPm2StartSuggestion(root, { deployPath: ['.'] });
    assert.equal(suggestion, 'dist/server.js');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('findPm2StartSuggestion: detecta subpasta aninhada out/api/server.js', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-pm2-nested-'));
  try {
    await fs.mkdir(path.join(root, 'out', 'api'), { recursive: true });
    await fs.writeFile(path.join(root, 'out', 'api', 'server.js'), 'console.log("api");');

    const suggestion = await findPm2StartSuggestion(root, { deployPath: ['.'] });
    assert.equal(suggestion, 'out/api/server.js');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('findPm2StartSuggestion: prioriza ecosystem.config.js se existir na raiz', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-pm2-eco-'));
  try {
    await fs.writeFile(path.join(root, 'ecosystem.config.js'), 'module.exports = {};');
    await fs.mkdir(path.join(root, 'dist'), { recursive: true });
    await fs.writeFile(path.join(root, 'dist', 'server.js'), 'console.log("running");');

    const suggestion = await findPm2StartSuggestion(root, { deployPath: ['.'] });
    assert.equal(suggestion, 'ecosystem.config.js');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

