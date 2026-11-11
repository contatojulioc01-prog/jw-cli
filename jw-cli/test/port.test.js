const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseUsedPorts, suggestFreePorts } = require('../src/commands/port');

test('port: parseUsedPorts detecta portas abertas no formato Linux (ss / netstat)', () => {
  const linuxOutput = `
State   Recv-Q  Send-Q   Local Address:Port    Peer Address:Port
LISTEN  0       128            0.0.0.0:22           0.0.0.0:*
LISTEN  0       511            0.0.0.0:5000         0.0.0.0:*
LISTEN  0       128          127.0.0.1:3306         0.0.0.0:*
LISTEN  0       512                  *:80                 *:*
`;

  const used = parseUsedPorts(linuxOutput, 'linux');
  assert.ok(used.has(22));
  assert.ok(used.has(5000));
  assert.ok(used.has(3306));
  assert.ok(used.has(80));
  assert.equal(used.has(5001), false);
});

test('port: parseUsedPorts detecta portas abertas no formato Windows (netstat -ano)', () => {
  const winOutput = `
  TCP    0.0.0.0:80             0.0.0.0:0              LISTENING       4
  TCP    0.0.0.0:443            0.0.0.0:0              LISTENING       4
  TCP    0.0.0.0:5000           0.0.0.0:0              LISTENING       1420
  TCP    [::]:3389              [::]:0                 LISTENING       880
`;

  const used = parseUsedPorts(winOutput, 'windows');
  assert.ok(used.has(80));
  assert.ok(used.has(443));
  assert.ok(used.has(5000));
  assert.ok(used.has(3389));
  assert.equal(used.has(5002), false);
});

test('port: suggestFreePorts sugere as primeiras portas livres a partir de um valor inicial', () => {
  const used = new Set([5000, 5001, 5003]);
  const suggestions = suggestFreePorts(used, 5000, 3);

  assert.deepEqual(suggestions, [5002, 5004, 5005]);
});

test('port: runPortCommand funciona sem projeto inicializado buscando do servidor global', async () => {
  const { runPortCommand } = require('../src/commands/port');
  const { saveServerConfig } = require('../src/lib/server-config');
  const os = require('os');
  const fs = require('fs/promises');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-port-test-'));
  await saveServerConfig(
    {
      version: 1,
      servers: [
        {
          name: 'srv-teste',
          protocol: 'ssh',
          host: '127.0.0.1',
          port: 22,
          user: 'root',
          auth: { type: 'password', password: '123' },
          os: 'linux',
        },
      ],
    },
    { directory: tmpDir }
  );

  const mockClient = {
    execCommand: async () => ({
      stdout: 'LISTEN 0 128 0.0.0.0:22 0.0.0.0:*\nLISTEN 0 128 0.0.0.0:80 0.0.0.0:*',
      stderr: '',
      code: 0,
    }),
    disconnect: async () => {},
  };

  const result = await runPortCommand({
    serverConfig: { directory: tmpDir },
    clientFactory: async () => mockClient,
  });

  assert.ok(Array.isArray(result.freePorts));
  assert.ok(result.freePorts.length > 0);
  assert.equal(result.usedPorts.includes(22), true);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

