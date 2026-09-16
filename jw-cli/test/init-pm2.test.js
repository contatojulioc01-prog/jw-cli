const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  ADD_PM2_PROCESS,
  findPm2StartSuggestion,
  normalizePm2StartArguments,
  parsePm2Processes,
  runInit,
  selectPm2Process,
} = require('../src/commands/init');

function jlist(processes) {
  return JSON.stringify(processes.map(({ id, name, status = 'online' }) => ({
    pm_id: id, name, pm2_env: { status },
  })));
}

function initAnswers() {
  return {
    protocol: 'ssh', host: 'server', port: 22, user: 'deploy',
    authType: 'password', password: 'secret', remotePath: '/apps',
    backupFolder: 'BKP', manifestFile: 'jw-deploys.json',
    identityName: 'Dev', deployPath: '.', deployFolder: 'publish',
    postDeployNpmInstall: false, hasCustomPostDeployCommand: false,
  };
}

test('init mostra pm2 list e salva o nome do processo existente', async () => {
  const commands = [];
  const outputs = [];
  const client = { execCommand: async (command) => {
    commands.push(command);
    if (command === 'pm2 list') return { code: 0, stdout: 'LISTA COMPLETA' };
    return { code: 0, stdout: jlist([{ id: 2, name: 'api' }]) };
  } };
  const prompt = async ([question]) => {
    assert.deepEqual(question.choices.map((choice) => choice.value), ['api', ADD_PM2_PROCESS]);
    return { pm2Process: 'api' };
  };

  assert.equal(await selectPm2Process(client, prompt, { writeOutput: (value) => outputs.push(value) }), 'api');
  assert.deepEqual(commands, ['pm2 list', 'pm2 jlist']);
  assert.deepEqual(outputs, ['LISTA COMPLETA']);
});

test('init cria um processo PM2 e retorna o novo nome', async () => {
  const commands = [];
  let query = 0;
  const client = { execCommand: async (command) => {
    commands.push(command);
    if (command === 'pm2 list') return { code: 0, stdout: 'LISTA' };
    if (command === 'pm2 jlist') {
      query += 1;
      const processes = query === 1 ? [{ id: 1, name: 'web' }] : [{ id: 1, name: 'web' }, { id: 4, name: 'api' }];
      return { code: 0, stdout: jlist(processes) };
    }
    return { code: 0, stdout: '' };
  } };
  const answers = [{ pm2Process: ADD_PM2_PROCESS }, { pm2StartArguments: 'app.js --name api' }];

  assert.equal(await selectPm2Process(client, async () => answers.shift(), { writeOutput: () => {} }), 'api');
  assert.deepEqual(commands, ['pm2 list', 'pm2 jlist', 'pm2 start app.js --name api', 'pm2 jlist']);
});

test('init sugere ecosystem sem executar o novo PM2', async () => {
  const commands = [];
  let promptCall = 0;
  const client = { execCommand: async (command) => {
    commands.push(command);
    return { code: 0, stdout: command === 'pm2 list' ? 'LISTA' : '[]' };
  } };
  const prompt = async ([question]) => {
    promptCall += 1;
    if (promptCall === 1) return { pm2Process: ADD_PM2_PROCESS };
    assert.equal(question.default, 'ecosystem.config.js');
    return { pm2StartArguments: question.default };
  };
  const result = await selectPm2Process(client, prompt, {
    deferCreation: true, startArgumentsDefault: 'ecosystem.config.js', writeOutput: () => {},
  });
  assert.deepEqual(result, { startArguments: 'ecosystem.config.js' });
  assert.deepEqual(commands, ['pm2 list', 'pm2 jlist']);
});

test('parser do PM2 preserva ID, nome e status', () => {
  assert.deepEqual(parsePm2Processes(jlist([{ id: 7, name: 'worker', status: 'stopped' }])), [
    { id: 7, name: 'worker', status: 'stopped' },
  ]);
});

test('init detecta ecosystem.config.js dentro da pasta de deploy', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-init-ecosystem-'));
  try {
    const publish = path.join(root, 'api', 'publish');
    await fs.mkdir(publish, { recursive: true });
    await fs.writeFile(path.join(publish, 'ecosystem.config.js'), 'module.exports = {};');
    const suggestion = await findPm2StartSuggestion(root, { deployPath: ['api/publish'] });
    assert.equal(suggestion, 'ecosystem.config.js');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('init detecta DLL executável e sugere dotnet como binário do PM2', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-init-dotnet-'));
  try {
    const publish = path.join(root, 'api', 'publish');
    await fs.mkdir(publish, { recursive: true });
    await fs.writeFile(path.join(publish, 'Controles.API.dll'), 'dll');
    await fs.writeFile(path.join(publish, 'Controles.API.runtimeconfig.json'), '{}');
    await fs.writeFile(path.join(publish, 'Dependency.dll'), 'dll');
    const suggestion = await findPm2StartSuggestion(root, {
      deployPath: ['api/publish'], remote: { os: 'linux' },
    });
    assert.equal(suggestion, 'dotnet --name Controles.API -- Controles.API.dll');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('argumento DLL digitado manualmente é convertido para o runtime dotnet no Linux', () => {
  assert.equal(
    normalizePm2StartArguments('Controles.API.dll', 'linux'),
    'dotnet --name Controles.API -- Controles.API.dll',
  );
  assert.equal(
    normalizePm2StartArguments('dotnet Controles.API.dll', 'linux'),
    'dotnet --name Controles.API -- Controles.API.dll',
  );
  assert.equal(normalizePm2StartArguments('Controles.API.dll', 'windows'), 'Controles.API.dll');
});

test('runInit salva novo PM2 como pendente sem executá-lo', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-init-pm2-'));
  const commands = [];
  const responses = [
    { serverNames: ['produção'] }, { remotePath_0: '/apps' },
    initAnswers(), { pm2Process: ADD_PM2_PROCESS },
    { pm2StartArguments: 'app.js --name api' },
  ];
  const globalConfig = { servers: [{
    name: 'produção', protocol: 'ssh', host: 'server', port: 22, user: 'deploy',
    os: 'linux',
    auth: { type: 'password', password: 'secret' },
  }] };
  const client = {
    execCommand: async (command) => {
      commands.push(command);
      return { code: 0, stdout: command === 'pm2 list' ? 'LISTA' : '[]' };
    },
    disconnect: async () => {},
  };
  try {
    await runInit({
      cwd: root, prompt: async () => responses.shift(),
      clientFactory: async () => client, writeOutput: () => {},
      globalConfig,
    });
    const config = JSON.parse(await fs.readFile(path.join(root, '.jw'), 'utf8'));
    assert.deepEqual(config.pm2ByServer, {
      produção: { startArguments: 'app.js --name api' },
    });
    assert.deepEqual(config.servers, ['produção']);
    assert.equal(config.remote, undefined);
    assert.deepEqual(config.remoteByServer, {
      produção: { remotePath: '/apps' },
    });
    assert.deepEqual(commands, ['pm2 list', 'pm2 jlist']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('runInit permite marcar vários servidores e salva um PM2 para cada um', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-init-multi-'));
  const responses = [
    { serverNames: ['produção', 'homologação'] },
    { remotePath_0: '/apps/prod', remotePath_1: '/apps/hml' },
    initAnswers(),
    { pm2Process: 'api' },
    { pm2Process: ADD_PM2_PROCESS },
    { pm2StartArguments: 'Worker.dll' },
  ];
  const globalConfig = { servers: [
    {
      name: 'produção', protocol: 'ssh', host: 'prod', port: 22, user: 'deploy', os: 'linux',
      auth: { type: 'password', password: 'secret' },
    },
    {
      name: 'homologação', protocol: 'ssh', host: 'hml', port: 22, user: 'deploy', os: 'linux',
      auth: { type: 'password', password: 'secret' },
    },
  ] };
  const prompt = async (questions) => {
    if (questions[0].name === 'serverNames') {
      assert.equal(questions[0].type, 'checkbox');
      assert.deepEqual(questions[0].choices.map((choice) => choice.value), ['produção', 'homologação']);
    }
    return responses.shift();
  };
  const clientFactory = async (config) => ({
    execCommand: async (command) => {
      if (command === 'pm2 list') return { code: 0, stdout: 'LISTA' };
      const processes = config.server === 'produção'
        ? [{ pm_id: 2, name: 'api', pm2_env: { status: 'online' } }] : [];
      return { code: 0, stdout: JSON.stringify(processes) };
    },
    disconnect: async () => {},
  });
  try {
    await runInit({
      cwd: root, prompt, clientFactory, globalConfig, writeOutput: () => {},
    });
    const config = JSON.parse(await fs.readFile(path.join(root, '.jw'), 'utf8'));
    assert.deepEqual(config.servers, ['produção', 'homologação']);
    assert.deepEqual(config.remoteByServer, {
      produção: { remotePath: '/apps/prod' },
      homologação: { remotePath: '/apps/hml' },
    });
    assert.deepEqual(config.pm2ByServer, {
      produção: { process: 'api' },
      homologação: { startArguments: 'dotnet --name Worker -- Worker.dll' },
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
