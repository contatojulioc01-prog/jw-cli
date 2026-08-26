const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { collectPendingChanges } = require('../src/commands/push');
const { getDeployPaths, parseDeployPaths, projectSnapshot } = require('../src/lib/deploy-paths');
const { scanProject } = require('../src/lib/scanner');

test('parseDeployPaths aceita múltiplas pastas e normaliza caminhos', () => {
  assert.deepEqual(parseDeployPaths('api\\publish, web/publish/, api/publish'), ['api/publish', 'web/publish']);
  assert.deepEqual(getDeployPaths({}), ['.']);
  assert.throws(() => getDeployPaths({ deployPath: ['../fora'] }), /deployPath inválido/);
  assert.throws(() => getDeployPaths({ deployPath: ['C:\\publish'] }), /deployPath inválido/);
  assert.throws(() => getDeployPaths({ deployPath: ['api/./publish'] }), /deployPath inválido/);
});

test('scanProject inclui somente os deployPath configurados', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-deploy-path-'));
  try {
    await fs.mkdir(path.join(root, 'api', 'publish'), { recursive: true });
    await fs.mkdir(path.join(root, 'web', 'publish'), { recursive: true });
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(path.join(root, 'api', 'publish', 'api.dll'), 'api');
    await fs.writeFile(path.join(root, 'web', 'publish', 'index.html'), 'web');
    await fs.writeFile(path.join(root, 'src', 'secret.txt'), 'fora');

    const snapshot = await scanProject(root, ['api/publish', 'web/publish']);

    assert.deepEqual(Object.keys(snapshot).sort(), ['api/publish/api.dll', 'web/publish/index.html']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('collectPendingChanges filtra snapshots antigos antes do primeiro push', () => {
  const state = {
    lastCommit: '1',
    commits: [{
      id: '1', pushed: false,
      snapshot: { 'api/publish/api.dll': 'a', 'src/secret.txt': 'b' },
    }],
  };

  const plan = collectPendingChanges(state, ['api/publish']);

  assert.deepEqual(plan.uploadFiles, ['api/publish/api.dll']);
  assert.deepEqual(plan.uploadTargets, { 'api/publish/api.dll': 'api.dll' });
});

test('projectSnapshot remove o prefixo local e impede colisões remotas', () => {
  assert.deepEqual(
    projectSnapshot({ 'api/publish/bin/api.dll': 'hash' }, ['api/publish']),
    { hashes: { 'bin/api.dll': 'hash' }, sources: { 'bin/api.dll': 'api/publish/bin/api.dll' } },
  );
  assert.throws(
    () => projectSnapshot({
      'api/publish/appsettings.json': 'a',
      'web/publish/appsettings.json': 'b',
    }, ['api/publish', 'web/publish']),
    /colisão de deploy/,
  );
});
