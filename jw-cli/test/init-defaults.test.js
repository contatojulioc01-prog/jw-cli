const assert = require('node:assert/strict');
const test = require('node:test');
const {
  buildConfig, buildQuestions, buildRemotePathQuestions, POST_DEPLOY_COMMANDS,
} = require('../src/commands/init');

test('init usa servidor global e não pergunta credenciais novamente', () => {
  const questions = buildQuestions({ protocol: 'ssh' });
  for (const name of ['protocol', 'host', 'port', 'user', 'authType', 'password', 'keyPath', 'os']) {
    assert.equal(questions.some((question) => question.name === name), false);
  }
  assert.equal(questions.some((question) => question.name === 'remotePath'), false);
  assert.equal(questions.some((question) => question.name === 'backupFormat'), false);
  assert.equal(questions.find((question) => question.name === 'backupEnabled').default, true);
  assert.equal(
    questions.find((question) => question.name === 'backupFolder').when({ backupEnabled: false }),
    false,
  );
  assert.equal(questions.find((question) => question.name === 'deployFolder').default, 'publish');
  assert.equal(questions.find((question) => question.name === 'hasCustomPostDeployCommand').choices[0].name, 'S - Sim');
  assert.deepEqual(POST_DEPLOY_COMMANDS.map(({ command }) => command), ['npm i']);
  for (const { name } of POST_DEPLOY_COMMANDS) {
    assert.ok(questions.some((question) => question.name === name));
  }
});

test('init cria um campo de caminho remoto para cada servidor marcado', () => {
  const questions = buildRemotePathQuestions([{ name: 'produção' }, { name: 'homologação' }]);
  assert.deepEqual(questions.map((question) => question.name), ['remotePath_0', 'remotePath_1']);
  assert.match(questions[0].message, /produção/);
  assert.match(questions[1].message, /homologação/);
});

test('init salva pasta de destino e processo PM2', () => {
  const server = {
    name: 'produção', protocol: 'ssh', host: 'server', port: 22,
    user: 'deploy', os: 'windows', auth: { type: 'password', password: 'secret' },
  };
  const config = buildConfig({
    remotePath: '/app', os: 'linux', backupFolder: 'BKP',
    manifestFile: 'jw-deploys.json', identityName: 'Dev', deployPath: 'project/backend/API/publish',
    deployFolder: 'api-prod', pm2Process: 'controles-api',
    postDeployNpmInstall: true,
    hasCustomPostDeployCommand: true, customPostDeployCommand: 'node scripts/warm-cache.js',
  }, server);

  assert.deepEqual(config.servers, ['produção']);
  assert.deepEqual(config.remoteByServer, { produção: { remotePath: '/app' } });
  assert.equal(config.remote.host, 'server');
  assert.equal(config.remote.os, 'windows');
  assert.equal(config.deployFolder, 'api-prod');
  assert.deepEqual(config.pm2ByServer, {
    produção: { process: 'controles-api' },
  });
  assert.deepEqual(config.deployPath, ['project/backend/API/publish']);
  assert.deepEqual(config.postDeployCommands, ['npm i', 'node scripts/warm-cache.js']);
  assert.deepEqual(config.backup, { enabled: true, folder: 'BKP', format: 'tar.gz' });
});

test('init permite desativar o ponto de backup e mantém tar.gz como formato único', () => {
  const config = buildConfig({
    remotePath: '/app', backupEnabled: false,
    manifestFile: 'jw-deploys.json', identityName: 'Dev', deployPath: 'publish',
    deployFolder: 'api',
  }, {
    name: 'produção', protocol: 'ssh', host: 'server', port: 22,
    user: 'deploy', os: 'linux', auth: { type: 'password', password: 'secret' },
  });

  assert.deepEqual(config.backup, { enabled: false, folder: 'BKP', format: 'tar.gz' });
});
