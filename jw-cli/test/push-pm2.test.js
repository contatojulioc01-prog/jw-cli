const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const {
  buildPostDeployCommand, pendingPm2StartArguments, runPush,
} = require('../src/commands/push');
const { saveServerConfig } = require('../src/lib/server-config');

async function createProject(options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-push-pm2-'));
  await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
  await fs.mkdir(path.join(root, 'backend', 'publish'), { recursive: true });
  await fs.writeFile(path.join(root, 'backend', 'publish', 'api.dll'), 'api');
  const config = {
    deployPath: ['backend/publish'], deployFolder: 'api-prod',
    remote: { protocol: 'ssh', remotePath: '/apps', os: 'linux' },
    backup: { folder: 'BKP', format: 'tar.gz' },
    postDeployCommands: ['npm i', 'npm run build'],
    identity: { name: 'Dev' }, manifestFile: 'jw-deploys.json',
  };
  config.pm2 = options.withPm2 === false
    ? { startArguments: 'app.js --name api' }
    : { process: 'controles-api' };
  await fs.writeFile(path.join(root, '.jw'), JSON.stringify(config));
  await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
    lastCommit: 'commit-1', commits: [{
      id: 'commit-1', date: '2026-08-26T12:00:00.000Z', message: 'deploy', pushed: false,
      snapshot: { 'backend/publish/api.dll': 'hash' },
    }],
  }));
  return root;
}

async function runFirstPushWithoutPm2(root, events) {
  let pm2Query = 0;
  const client = {
    execCommand: async (command) => {
      if (command.includes('npm i')) events.push('npm i');
      else if (command.includes('npm run build')) events.push('npm run build');
      else events.push(command);
      if (command === 'pm2 list') return { code: 0, stdout: 'LISTA' };
      if (command === 'pm2 jlist') {
        pm2Query += 1;
        const processes = pm2Query === 1
          ? [] : [{ pm_id: 8, name: 'api', pm2_env: { status: 'online' } }];
        return { code: 0, stdout: JSON.stringify(processes) };
      }
      return { code: 0 };
    },
    uploadFile: async () => events.push('upload'), deleteFile: async () => true,
    disconnect: async () => events.push('disconnect'),
  };
  return runPush({
    cwd: root, clientFactory: async () => client,
    backupCreator: async () => { events.push('backup'); return '/apps/BKP/backup.tar.gz'; },
    manifestAppender: async () => events.push('manifest'),
    prompt: async () => ({ pm2Process: 8 }), writeOutput: () => {},
    progress: {
      start: (total) => events.push(`progress start ${total}`),
      update: (current) => events.push(`progress update ${current}`),
      finish: () => events.push('progress finish'), stop: () => events.push('progress stop'),
    },
  });
}

test('push para o PM2 e envia o conteúdo para a pasta remota escolhida', async () => {
  const root = await createProject();
  const events = [];
  const client = {
    execCommand: async (command) => { events.push(command); return { code: 0, stdout: '', stderr: '' }; },
    uploadFile: async (_local, remote) => events.push(`upload ${remote}`),
    deleteFile: async () => true,
    disconnect: async () => events.push('disconnect'),
  };
  try {
    await runPush({
      cwd: root,
      clientFactory: async () => client,
      backupCreator: async () => { events.push('backup'); return '/apps/BKP/backup.tar.gz'; },
      manifestAppender: async () => events.push('manifest'),
      now: () => new Date('2026-08-26T12:00:00.000Z'), uuid: () => 'deploy-1',
    });

    assert.deepEqual(events, [
      'pm2 stop controles-api', 'backup', 'upload /apps/api-prod/api.dll',
      "cd '/apps/api-prod' && npm i", "cd '/apps/api-prod' && npm run build",
      'manifest', 'pm2 start controles-api', 'disconnect',
    ]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('push sem backup ainda envia os arquivos e reinicia o PM2', async () => {
  const root = await createProject();
  const configPath = path.join(root, '.jw');
  const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
  config.backup.enabled = false;
  await fs.writeFile(configPath, JSON.stringify(config));
  const events = [];
  let manifestInfo;
  const client = {
    execCommand: async (command) => { events.push(command); return { code: 0 }; },
    uploadFile: async (_local, remote) => events.push(`upload ${remote}`),
    deleteFile: async () => true,
    disconnect: async () => events.push('disconnect'),
  };
  try {
    const result = await runPush({
      cwd: root,
      clientFactory: async () => client,
      backupCreator: async () => { throw new Error('backup não deveria ser criado'); },
      manifestAppender: async (_client, _config, info) => {
        manifestInfo = info;
        events.push('manifest');
      },
    });

    assert.equal(result.backupFile, undefined);
    assert.equal(manifestInfo.backupFile, null);
    assert.deepEqual(events, [
      'pm2 stop controles-api', 'upload /apps/api-prod/api.dll',
      `cd '/apps/api-prod' && npm i`, `cd '/apps/api-prod' && npm run build`,
      'manifest', 'pm2 start controles-api', 'disconnect',
    ]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('primeiro push cria o PM2 pendente somente depois do deploy', async () => {
  const root = await createProject({ withPm2: false });
  const events = [];
  try {
    await runFirstPushWithoutPm2(root, events);
    const config = JSON.parse(await fs.readFile(path.join(root, '.jw'), 'utf8'));
    assert.deepEqual(config.pm2, { process: 8 });
    assert.deepEqual(events, [
      'backup', 'progress start 1', 'upload', 'progress update 1', 'progress finish',
      'npm i', 'npm run build', 'pm2 jlist',
      `cd '/apps/api-prod' && pm2 start app.js --name api`,
      'pm2 jlist', 'manifest', 'disconnect',
    ]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('push tenta reiniciar o PM2 quando o deploy falha', async () => {
  const root = await createProject();
  const commands = [];
  const client = {
    execCommand: async (command) => { commands.push(command); return { code: 0 }; },
    uploadFile: async () => { throw new Error('upload falhou'); },
    disconnect: async () => {},
  };
  try {
    await assert.rejects(() => runPush({
      cwd: root, clientFactory: async () => client,
      backupCreator: async () => '/apps/BKP/backup.tar.gz', manifestAppender: async () => {},
    }), /upload falhou/);
    assert.deepEqual(commands, ['pm2 stop controles-api', 'pm2 start controles-api']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('falha em comando pós-deploy interrompe a sequência e reinicia o PM2', async () => {
  const root = await createProject();
  const commands = [];
  let manifestCalled = false;
  const client = {
    execCommand: async (command) => {
      commands.push(command);
      if (command.includes('npm i')) return { code: 1, stderr: 'npm falhou' };
      return { code: 0 };
    },
    uploadFile: async () => {}, deleteFile: async () => true, disconnect: async () => {},
  };
  try {
    await assert.rejects(() => runPush({
      cwd: root, clientFactory: async () => client,
      backupCreator: async () => '/apps/BKP/backup.tar.gz',
      manifestAppender: async () => { manifestCalled = true; },
    }), /Falha no comando pós-deploy "npm i": npm falhou/);
    assert.deepEqual(commands, [
      'pm2 stop controles-api', "cd '/apps/api-prod' && npm i", 'pm2 start controles-api',
    ]);
    assert.equal(manifestCalled, false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('comando pós-deploy no Windows usa PowerShell na pasta de destino', () => {
  const remoteCommand = buildPostDeployCommand(
    { remote: { os: 'windows' } }, 'C:/apps/api-prod', 'npm i',
  );
  const encoded = remoteCommand.split(' ').at(-1);
  const script = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.match(script, /Set-Location -LiteralPath 'C:\/apps\/api-prod'/);
  assert.match(script, /npm i/);
});

test('push corrige configuração antiga que guardava somente o nome da DLL', () => {
  assert.equal(pendingPm2StartArguments({
    remote: { protocol: 'ssh', os: 'linux' },
    pm2: { startArguments: 'Controles.API.dll' },
  }), 'dotnet --name Controles.API -- Controles.API.dll');
});

test('push pergunta o destino e controla commits separadamente por servidor', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-push-multi-'));
  const globalDirectory = path.join(root, 'global');
  await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
  await fs.mkdir(path.join(root, 'publish'), { recursive: true });
  await fs.writeFile(path.join(root, 'publish', 'api.dll'), 'api');
  await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
    servers: ['produção', 'homologação'],
    deployPath: ['publish'], deployFolder: 'api',
    remoteByServer: {
      produção: { remotePath: '/apps/prod' },
      homologação: { remotePath: '/apps/hml' },
    },
    backup: { folder: 'BKP', format: 'tar.gz' },
    manifestFile: 'jw-deploys.json',
    pm2ByServer: {
      produção: { process: 1 },
      homologação: { process: 5 },
    },
  }));
  await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
    lastCommit: 'commit-1',
    commits: [{
      id: 'commit-1', message: 'deploy', pushed: false, pushedTo: [],
      snapshot: { 'publish/api.dll': 'hash' },
    }],
  }));
  await saveServerConfig({ servers: [
    {
      name: 'produção', protocol: 'ssh', host: 'prod', port: 22, user: 'deploy', os: 'linux',
      auth: { type: 'password', password: 'secret' },
    },
    {
      name: 'homologação', protocol: 'ssh', host: 'hml', port: 22, user: 'deploy', os: 'linux',
      auth: { type: 'password', password: 'secret' },
    },
  ] }, { directory: globalDirectory });
  const commands = [];
  const clientFactory = async (config) => ({
    execCommand: async (command) => {
      commands.push(`${config.server}: ${command}`);
      return { code: 0 };
    },
    uploadFile: async (_local, remote) => commands.push(`${config.server}: upload ${remote}`),
    deleteFile: async () => {},
    disconnect: async () => {},
  });
  const common = {
    cwd: root,
    serverConfig: { directory: globalDirectory },
    clientFactory,
    backupCreator: async (_client, config) => `${config.remote.remotePath}/BKP/backup.tar.gz`,
    manifestAppender: async () => {},
  };
  try {
    await runPush({
      ...common,
      prompt: async ([question]) => {
        assert.equal(question.name, 'deployServer');
        return { deployServer: 'produção' };
      },
    });
    let state = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
    assert.deepEqual(state.commits[0].pushedTo, ['produção']);
    assert.equal(state.commits[0].pushed, false);

    await runPush({ ...common, serverName: 'homologação' });
    state = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
    assert.deepEqual(state.commits[0].pushedTo, ['produção', 'homologação']);
    assert.equal(state.commits[0].pushed, true);
    assert.ok(state.lastPushes.produção);
    assert.ok(state.lastPushes.homologação);
    assert.ok(commands.includes('produção: pm2 stop 1'));
    assert.ok(commands.includes('homologação: pm2 stop 5'));
    assert.ok(commands.includes('produção: upload /apps/prod/api/api.dll'));
    assert.ok(commands.includes('homologação: upload /apps/hml/api/api.dll'));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
