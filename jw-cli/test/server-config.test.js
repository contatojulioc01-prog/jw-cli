const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { buildServerQuestions, runServerConfig } = require('../src/commands/config');
const {
  loadConfig, projectConfigForSave, saveConfig,
} = require('../src/lib/project-config');
const {
  loadServerConfig, maskServer, saveServerConfig, upsertServer,
} = require('../src/lib/server-config');

function sshServer(name, host) {
  return {
    name, protocol: 'ssh', host, port: 22, user: 'deploy',
    os: 'linux',
    auth: { type: 'password', password: 'secret' },
  };
}

test('jw config pergunta o sistema operacional do servidor', () => {
  const question = buildServerQuestions({ os: 'windows' })
    .find((item) => item.name === 'os');
  assert.equal(question.default, 'windows');
  assert.deepEqual(question.choices.map((choice) => choice.value), ['linux', 'windows']);
});

test('salvamento mantém o mapa PM2 sem persistir o servidor resolvido', () => {
  const stored = projectConfigForSave({
    servers: ['produção', 'homologação'],
    server: 'produção',
    remote: { remotePath: '/apps', os: 'linux', host: 'prod' },
    pm2: { process: 9 },
    pm2ByServer: {
      produção: { process: 1 },
      homologação: { process: 5 },
    },
  });
  assert.equal(stored.server, undefined);
  assert.equal(stored.pm2, undefined);
  assert.deepEqual(stored.pm2ByServer, {
    produção: { process: 1 },
    homologação: { process: 5 },
  });
});

test('configurações globais antigas sem OS continuam legíveis', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-legacy-config-'));
  try {
    await fs.writeFile(path.join(directory, 'config.json'), JSON.stringify({
      version: 1,
      servers: [{
        name: 'antigo', protocol: 'ssh', host: 'old.local', port: 22, user: 'deploy',
        auth: { type: 'password', password: 'secret' },
      }],
    }));
    const config = await loadServerConfig({ directory });
    assert.equal(config.servers[0].name, 'antigo');
    assert.equal(config.servers[0].os, undefined);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('config global armazena múltiplos servidores e mascara senhas', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-global-config-'));
  try {
    await upsertServer(sshServer('produção', 'prod.local'), { directory });
    await upsertServer(sshServer('homologação', 'hml.local'), { directory });
    const config = await loadServerConfig({ directory });
    assert.equal(config.servers.length, 2);
    assert.equal(config.servers[0].os, 'linux');
    assert.equal(maskServer(config.servers[0]).auth.password, '********');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('projeto salva só a referência e resolve credenciais do config global', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-project-server-'));
  const directory = path.join(root, 'global');
  try {
    await saveServerConfig({ servers: [sshServer('produção', 'prod.local')] }, { directory });
    await saveConfig(root, {
      server: 'produção', deployPath: ['.'],
      remote: {
        protocol: 'ssh', host: 'prod.local', port: 22, user: 'deploy',
        auth: { type: 'password', password: 'secret' },
        remotePath: '/apps', os: 'linux',
      },
    });
    const stored = JSON.parse(await fs.readFile(path.join(root, '.jw'), 'utf8'));
    assert.deepEqual(stored.remote, { remotePath: '/apps', os: 'linux' });
    assert.equal(JSON.stringify(stored).includes('secret'), false);

    const resolved = await loadConfig(root, { serverConfig: { directory } });
    assert.equal(resolved.remote.host, 'prod.local');
    assert.equal(resolved.remote.auth.password, 'secret');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('projeto resolve credenciais e PM2 do servidor solicitado', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-project-multi-server-'));
  const directory = path.join(root, 'global');
  try {
    await saveServerConfig({ servers: [
      sshServer('produção', 'prod.local'),
      sshServer('homologação', 'hml.local'),
    ] }, { directory });
    await saveConfig(root, {
      servers: ['produção', 'homologação'],
      deployPath: ['.'],
      remoteByServer: {
        produção: { remotePath: '/apps/prod' },
        homologação: { remotePath: '/apps/hml' },
      },
      pm2ByServer: {
        produção: { process: 1 },
        homologação: { process: 5 },
      },
    });
    const config = await loadConfig(root, {
      serverName: 'homologação',
      serverConfig: { directory },
    });
    assert.equal(config.server, 'homologação');
    assert.equal(config.remote.host, 'hml.local');
    assert.equal(config.remote.remotePath, '/apps/hml');
    assert.deepEqual(config.pm2, { process: 5 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('jw config cadastra credenciais de um servidor', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-command-config-'));
  const responses = [
    { name: 'produção' },
    {
      protocol: 'ssh', host: 'prod.local', port: 22, user: 'deploy',
      os: 'windows',
      authType: 'password', password: 'secret',
    },
  ];
  try {
    const result = await runServerConfig({
      serverConfig: { directory }, prompt: async () => responses.shift(),
    });
    assert.equal(result.auth.password, '********');
    const config = await loadServerConfig({ directory });
    assert.equal(config.servers[0].host, 'prod.local');
    assert.equal(config.servers[0].os, 'windows');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
