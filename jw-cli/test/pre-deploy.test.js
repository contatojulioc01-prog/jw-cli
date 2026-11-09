const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { runPush } = require('../src/commands/push');

test('push executa preDeployCommands antes de verificar e enviar os arquivos', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-pre-deploy-test-'));
  const commandsRun = [];

  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
      deployPath: ['.'],
      preDeployCommands: ['npm run build', 'dotnet test'],
      pm2: { process: 'app' },
      remote: { protocol: 'ssh', host: 'test.local', port: 22, remotePath: '/apps/test' },
    }));
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
      lastCommit: 'commit-1',
      commits: [{
        id: 'commit-1',
        message: 'teste pre-deploy',
        snapshot: { 'app.js': 'hash-1' },
        pushed: false,
        pushedTo: [],
      }],
    }));
    await fs.writeFile(path.join(root, 'app.js'), 'console.log(1);');

    const uploaded = [];
    const mockClient = {
      uploadFile: async (local, remote) => uploaded.push({ local, remote }),
      deleteFile: async () => {},
      execCommand: async () => ({ code: 0 }),
      disconnect: async () => {},
    };

    await runPush({
      cwd: root,
      clientFactory: async () => mockClient,
      backupCreator: async () => 'backup_test.tar.gz',
      manifestAppender: async () => {},
      preDeployRunner: async (cmd) => {
        commandsRun.push(cmd);
        return { stdout: `ok ${cmd}`, stderr: '' };
      },
    });

    assert.deepEqual(commandsRun, ['npm run build', 'dotnet test']);
    assert.equal(uploaded.length, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('push aborta se qualquer preDeployCommand falhar', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-pre-deploy-fail-'));
  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
      deployPath: ['.'],
      preDeployCommands: ['build-failing'],
      remote: { protocol: 'ssh', host: 'test.local', port: 22, remotePath: '/apps/test' },
    }));
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
      lastCommit: 'commit-1',
      commits: [{
        id: 'commit-1',
        message: 'teste pre-deploy fail',
        snapshot: { 'app.js': 'hash-1' },
        pushed: false,
        pushedTo: [],
      }],
    }));
    await fs.writeFile(path.join(root, 'app.js'), 'console.log(1);');

    let clientConnected = false;
    await assert.rejects(
      runPush({
        cwd: root,
        clientFactory: async () => { clientConnected = true; return {}; },
        preDeployRunner: async () => {
          const err = new Error('Build error');
          err.stderr = 'Compilation failed';
          throw err;
        },
      }),
      /Falha no comando pré-deploy "build-failing": Compilation failed/
    );

    assert.equal(clientConnected, false, 'Não deve abrir conexão com o servidor se o pré-deploy falhar');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
