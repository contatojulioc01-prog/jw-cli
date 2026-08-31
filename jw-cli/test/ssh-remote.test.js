const assert = require('node:assert/strict');
const test = require('node:test');
const { SshRemoteClient } = require('../src/lib/remote/ssh');

test('uploadFile envia Buffer diretamente sem interpreta-lo como caminho local', async () => {
  const calls = [];
  const sftp = {
    stat: (_remotePath, callback) => callback(null, { isDirectory: () => true }),
    writeFile: (remotePath, contents, callback) => {
      calls.push({ method: 'writeFile', remotePath, contents });
      callback(null);
    },
    fastPut: (_localPath, _remotePath, callback) => {
      calls.push({ method: 'fastPut' });
      callback(null);
    },
  };
  const client = new SshRemoteClient();
  client.connected = true;
  client.sftp = sftp;

  const contents = Buffer.from('.env.example\nagenda.db\n');
  await client.uploadFile(contents, '/apps/BKP/_jw-backup-list.txt');

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'writeFile');
  assert.equal(calls[0].remotePath, '/apps/BKP/_jw-backup-list.txt');
  assert.deepEqual(calls[0].contents, contents);
});

test('uploadFile continua usando fastPut para um caminho de arquivo', async () => {
  const calls = [];
  const sftp = {
    stat: (_remotePath, callback) => callback(null, { isDirectory: () => true }),
    writeFile: (_remotePath, _contents, callback) => {
      calls.push({ method: 'writeFile' });
      callback(null);
    },
    fastPut: (localPath, remotePath, callback) => {
      calls.push({ method: 'fastPut', localPath, remotePath });
      callback(null);
    },
  };
  const client = new SshRemoteClient();
  client.connected = true;
  client.sftp = sftp;

  await client.uploadFile('C:\\temp\\app.js', '/apps/app.js');

  assert.deepEqual(calls, [{
    method: 'fastPut',
    localPath: 'C:\\temp\\app.js',
    remotePath: '/apps/app.js',
  }]);
});
