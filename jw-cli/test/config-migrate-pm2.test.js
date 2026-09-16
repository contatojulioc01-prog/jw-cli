const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runMigratePm2 } = require('../src/commands/config');

test('migrate-pm2 substitui IDs antigos pelos nomes encontrados no servidor', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-migrate-pm2-'));
  const commands = [];
  const disconnections = [];
  const config = {
    servers: ['produção', 'homologação'],
    remoteByServer: {
      produção: { remotePath: '/apps/prod' },
      homologação: { remotePath: '/apps/hml' },
    },
    pm2ByServer: {
      produção: { process: 1 },
      homologação: { process: 5 },
    },
  };
  const globalConfig = {
    servers: [
      { name: 'produção', protocol: 'ssh', host: 'prod', port: 22, user: 'deploy', os: 'linux', auth: { type: 'password', password: 'secret' } },
      { name: 'homologação', protocol: 'ssh', host: 'hml', port: 22, user: 'deploy', os: 'linux', auth: { type: 'password', password: 'secret' } },
    ],
  };
  await fs.writeFile(path.join(root, '.jw'), JSON.stringify(config));
  const globalDirectory = path.join(root, 'global');
  await fs.mkdir(globalDirectory);
  await fs.writeFile(path.join(globalDirectory, 'config.json'), JSON.stringify(globalConfig));
  try {
    const result = await runMigratePm2({
      cwd: root,
      serverConfig: { directory: globalDirectory },
      clientFactory: async (resolved) => ({
        execCommand: async (command) => {
          commands.push(`${resolved.server}: ${command}`);
          const process = resolved.server === 'produção'
            ? { pm_id: 1, name: 'api-prod', pm2_env: { status: 'online' } }
            : { pm_id: 5, name: 'api-hml', pm2_env: { status: 'online' } };
          return { code: 0, stdout: JSON.stringify([process]) };
        },
        disconnect: async () => disconnections.push(resolved.server),
      }),
    });

    assert.deepEqual(result, [
      { serverName: 'produção', name: 'api-prod' },
      { serverName: 'homologação', name: 'api-hml' },
    ]);
    const migrated = JSON.parse(await fs.readFile(path.join(root, '.jw'), 'utf8'));
    assert.deepEqual(migrated.pm2ByServer, {
      produção: { process: 'api-prod' },
      homologação: { process: 'api-hml' },
    });
    assert.deepEqual(commands, ['produção: pm2 jlist', 'homologação: pm2 jlist']);
    assert.deepEqual(disconnections, ['produção', 'homologação']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
