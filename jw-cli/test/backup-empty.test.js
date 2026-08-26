const assert = require('node:assert/strict');
const test = require('node:test');
const { createBackup } = require('../src/lib/backup');

test('createBackup gera backup vazio quando zip retorna código 12', async () => {
  const uploads = [];
  const client = {
    fileExists: async () => false,
    execCommand: async () => ({ code: 12, stdout: '', stderr: '' }),
    list: async () => [],
    uploadFile: async (localPath, remotePath) => uploads.push({ localPath, remotePath }),
  };
  const config = {
    remote: { protocol: 'ssh', os: 'linux', remotePath: '/home/ti/teste2' },
    backup: { folder: 'BKP', format: 'zip' },
  };

  const backup = await createBackup(client, config, { now: () => new Date(2026, 7, 26, 12, 0, 0) });

  assert.equal(backup, '/home/ti/teste2/BKP/backup_20260826_120000.zip');
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].remotePath, backup);
});
