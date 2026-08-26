const assert = require('node:assert/strict');
const test = require('node:test');
const { buildConfig, buildQuestions, POST_DEPLOY_COMMANDS } = require('../src/commands/init');

test('init seleciona SSH e senha por padrão', () => {
  const questions = buildQuestions();
  assert.equal(questions.find((question) => question.name === 'protocol').default, 'ssh');
  assert.equal(questions.find((question) => question.name === 'authType').default, 'password');
  assert.equal(questions.find((question) => question.name === 'backupFormat').default, 'tar.gz');
  assert.equal(questions.find((question) => question.name === 'deployFolder').default, 'publish');
  assert.equal(questions.find((question) => question.name === 'hasCustomPostDeployCommand').choices[0].name, 'S - Sim');
  assert.deepEqual(POST_DEPLOY_COMMANDS.map(({ command }) => command), ['npm i']);
  for (const { name } of POST_DEPLOY_COMMANDS) {
    assert.ok(questions.some((question) => question.name === name));
  }
});

test('init salva pasta de destino e processo PM2', () => {
  const config = buildConfig({
    protocol: 'ssh', authType: 'password', password: 'secret', host: 'server', port: 22,
    user: 'deploy', remotePath: '/app', os: 'linux', backupFolder: 'BKP', backupFormat: 'tar.gz',
    manifestFile: 'jw-deploys.json', identityName: 'Dev', deployPath: 'project/backend/API/publish',
    deployFolder: 'api-prod', pm2Process: 'controles-api',
    postDeployNpmInstall: true,
    hasCustomPostDeployCommand: true, customPostDeployCommand: 'node scripts/warm-cache.js',
  });

  assert.equal(config.deployFolder, 'api-prod');
  assert.deepEqual(config.pm2, { process: 'controles-api' });
  assert.deepEqual(config.deployPath, ['project/backend/API/publish']);
  assert.deepEqual(config.postDeployCommands, ['npm i', 'node scripts/warm-cache.js']);
});
