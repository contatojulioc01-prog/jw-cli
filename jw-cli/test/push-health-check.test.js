const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const { runPush } = require('../src/commands/push');

test('push: executa health-check pós-deploy com sucesso', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-push-health-ok-'));
  try {
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
      deployPaths: ['./'],
      remote: { host: '127.0.0.1', user: 'root', remotePath: '/apps/test', protocol: 'ssh' },
      pm2: { process: 'app-service' },
      healthCheck: {
        enabled: true,
        url: 'http://127.0.0.1:3000/health',
        expectedStatus: 200,
      },
    }));
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
      head: 'c1',
      commits: [{ id: 'c1', message: 'test commit', tree: { 'index.js': 'hash' } }],
    }));
    await fs.writeFile(path.join(root, 'index.js'), 'console.log(1);');

    let healthChecked = false;
    const client = {
      uploadFile: async () => {},
      deleteFile: async () => {},
      execCommand: async () => ({ code: 0 }),
      disconnect: async () => {},
    };

    await runPush({
      cwd: root,
      clientFactory: async () => client,
      backupCreator: async () => 'backup.tar.gz',
      manifestAppender: async () => {},
      healthCheckRunner: async (url) => {
        healthChecked = true;
        return { status: 200 };
      },
    });

    assert.equal(healthChecked, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('push: aciona auto-rollback quando health-check pós-deploy falha', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-push-health-fail-'));
  try {
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
      deployPaths: ['./'],
      remote: { host: '127.0.0.1', user: 'root', remotePath: '/apps/test', protocol: 'ssh' },
      pm2: { process: 'app-service' },
      healthCheck: {
        enabled: true,
        url: 'http://127.0.0.1:3000/health',
        expectedStatus: 200,
        maxRetries: 1,
        autoRollback: true,
      },
    }));
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
      head: 'c1',
      commits: [{ id: 'c1', message: 'test commit', tree: { 'index.js': 'hash' } }],
    }));
    await fs.writeFile(path.join(root, 'index.js'), 'console.log(1);');

    let rollbackExecuted = false;
    const client = {
      uploadFile: async () => {},
      deleteFile: async () => {},
      downloadBuffer: async () => Buffer.from(JSON.stringify({ deploys: [] })),
      execCommand: async (cmd) => {
        if (cmd.includes('tar -xzf')) {
          rollbackExecuted = true;
        }
        return { code: 0, stdout: 'backup_antigo.tar.gz' };
      },
      disconnect: async () => {},
    };

    await assert.rejects(
      () => runPush({
        cwd: root,
        clientFactory: async () => client,
        backupCreator: async () => 'backup_atual.tar.gz',
        manifestAppender: async () => {},
        healthCheckRunner: async () => ({ status: 500 }),
        healthCheckSleepMs: 0,
      }),
      /Health Check falhou/
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
