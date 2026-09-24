const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { runServerDeploy } = require('../src/commands/server-deploy');
const { saveServerConfig } = require('../src/lib/server-config');

async function setupMultiServerProject() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-server-deploy-'));
  const globalDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-global-'));
  await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'index.js'), 'console.log(1);');

  const config = {
    servers: ['produção', 'dev'],
    remoteByServer: {
      produção: { remotePath: '/apps/prod' },
      dev: { remotePath: '/apps/dev' },
    },
    pm2ByServer: {
      produção: { process: 'api-prod' },
      dev: { process: 'api-dev' },
    },
    backup: { enabled: false },
  };

  await fs.writeFile(path.join(root, '.jw'), JSON.stringify(config));
  await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
    commits: [],
    lastCommit: null,
  }));

  await saveServerConfig({
    servers: [
      {
        name: 'produção', protocol: 'ssh', host: 'prod.example.com', port: 22, user: 'deploy', os: 'linux',
        auth: { type: 'password', password: 'secret' },
      },
      {
        name: 'dev', protocol: 'ssh', host: 'dev.example.com', port: 22, user: 'deploy', os: 'linux',
        auth: { type: 'password', password: 'secret' },
      },
    ],
  }, { directory: globalDirectory });

  return { root, globalDirectory };
}

function mockClient(events) {
  return {
    execCommand: async (cmd) => {
      events.push(cmd);
      return { code: 0, stdout: '' };
    },
    uploadFile: async (local, remote) => {
      events.push(`upload:${remote}`);
      return true;
    },
    deleteFile: async () => true,
    disconnect: async () => {
      events.push('disconnect');
      return true;
    },
  };
}

test('jw prod cria commit com mensagem e executa push para o servidor de produção', async () => {
  const { root, globalDirectory } = await setupMultiServerProject();
  const events = [];

  const result = await runServerDeploy('prod', 'feat: update index.js', {
    cwd: root,
    clientFactory: async () => mockClient(events),
    manifestAppender: async () => true,
    serverConfig: { directory: globalDirectory },
    progress: { start: () => {}, update: () => {}, finish: () => {}, stop: () => {} },
  });

  assert.equal(result.server, 'produção');
  assert.equal(result.uploadedFiles.length, 1);
  assert.equal(result.uploadedFiles[0], 'src/index.js');

  const state = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
  assert.equal(state.commits.length, 1);
  assert.equal(state.commits[0].message, 'feat: update index.js');
  assert.deepEqual(state.commits[0].pushedTo, ['produção']);

  await fs.rm(root, { recursive: true, force: true });
});

test('jw dev cria commit e executa push para o servidor dev', async () => {
  const { root, globalDirectory } = await setupMultiServerProject();
  const events = [];

  const result = await runServerDeploy('dev', 'fix: dev bug', {
    cwd: root,
    clientFactory: async () => mockClient(events),
    manifestAppender: async () => true,
    serverConfig: { directory: globalDirectory },
    progress: { start: () => {}, update: () => {}, finish: () => {}, stop: () => {} },
  });

  assert.equal(result.server, 'dev');
  assert.equal(result.uploadedFiles.length, 1);

  const state = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
  assert.equal(state.commits.length, 1);
  assert.equal(state.commits[0].message, 'fix: dev bug');
  assert.deepEqual(state.commits[0].pushedTo, ['dev']);

  await fs.rm(root, { recursive: true, force: true });
});

test('jw prod funciona com diretório limpo se já houver commits pendentes', async () => {
  const { root, globalDirectory } = await setupMultiServerProject();
  const events = [];

  // Primeiro commit e push em dev
  await runServerDeploy('dev', 'commit 1', {
    cwd: root,
    clientFactory: async () => mockClient(events),
    manifestAppender: async () => true,
    serverConfig: { directory: globalDirectory },
    progress: { start: () => {}, update: () => {}, finish: () => {}, stop: () => {} },
  });

  // Agora rodar jw prod sem novas alterações locais (deve enviar o commit 1 para prod)
  const result = await runServerDeploy('prod', undefined, {
    cwd: root,
    clientFactory: async () => mockClient(events),
    manifestAppender: async () => true,
    serverConfig: { directory: globalDirectory },
    progress: { start: () => {}, update: () => {}, finish: () => {}, stop: () => {} },
  });

  assert.equal(result.server, 'produção');
  const state = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
  assert.equal(state.commits[0].pushed, true);
  assert.deepEqual(state.commits[0].pushedTo.sort(), ['dev', 'produção'].sort());

  await fs.rm(root, { recursive: true, force: true });
});

test('jw prod com dry-run simula deploy sem enviar arquivos', async () => {
  const { root, globalDirectory } = await setupMultiServerProject();

  const result = await runServerDeploy('prod', 'teste dry-run', {
    cwd: root,
    dryRun: true,
    serverConfig: { directory: globalDirectory },
    progress: { start: () => {}, update: () => {}, finish: () => {}, stop: () => {} },
  });

  assert.equal(result.dryRun, true);
  assert.equal(result.server, 'produção');

  await fs.rm(root, { recursive: true, force: true });
});
