const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { buildPostDeployCommand, runPush } = require('../src/commands/push');

async function createProject() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-push-pm2-'));
  await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
  await fs.mkdir(path.join(root, 'backend', 'publish'), { recursive: true });
  await fs.writeFile(path.join(root, 'backend', 'publish', 'api.dll'), 'api');
  await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
    deployPath: ['backend/publish'], deployFolder: 'api-prod',
    remote: { protocol: 'ssh', remotePath: '/apps', os: 'linux' },
    backup: { folder: 'BKP', format: 'tar.gz' },
    pm2: { process: 'controles-api' }, postDeployCommands: ['npm i', 'npm run build'],
    identity: { name: 'Dev' }, manifestFile: 'jw-deploys.json',
  }));
  await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
    lastCommit: 'commit-1', commits: [{
      id: 'commit-1', date: '2026-08-26T12:00:00.000Z', message: 'deploy', pushed: false,
      snapshot: { 'backend/publish/api.dll': 'hash' },
    }],
  }));
  return root;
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
