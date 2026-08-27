const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  ADD_PM2_PROCESS,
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
    authType: 'password', password: 'secret', remotePath: '/apps', os: 'linux',
    backupFolder: 'BKP', backupFormat: 'tar.gz', manifestFile: 'jw-deploys.json',
    identityName: 'Dev', deployPath: '.', deployFolder: 'publish',
    postDeployNpmInstall: false, hasCustomPostDeployCommand: false,
  };
}

test('init mostra pm2 list e permite selecionar um ID existente', async () => {
  const commands = [];
  const outputs = [];
  const client = { execCommand: async (command) => {
    commands.push(command);
    if (command === 'pm2 list') return { code: 0, stdout: 'LISTA COMPLETA' };
    return { code: 0, stdout: jlist([{ id: 2, name: 'api' }]) };
  } };
  const prompt = async ([question]) => {
    assert.deepEqual(question.choices.map((choice) => choice.value), [2, ADD_PM2_PROCESS]);
    return { pm2Process: 2 };
  };

  assert.equal(await selectPm2Process(client, prompt, { writeOutput: (value) => outputs.push(value) }), 2);
  assert.deepEqual(commands, ['pm2 list', 'pm2 jlist']);
  assert.deepEqual(outputs, ['LISTA COMPLETA']);
});

test('init cria um processo PM2 e retorna o novo ID', async () => {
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

  assert.equal(await selectPm2Process(client, async () => answers.shift(), { writeOutput: () => {} }), 4);
  assert.deepEqual(commands, ['pm2 list', 'pm2 jlist', 'pm2 start app.js --name api', 'pm2 jlist']);
});

test('parser do PM2 preserva ID, nome e status', () => {
  assert.deepEqual(parsePm2Processes(jlist([{ id: 7, name: 'worker', status: 'stopped' }])), [
    { id: 7, name: 'worker', status: 'stopped' },
  ]);
});

test('runInit salva no projeto o ID PM2 selecionado', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-init-pm2-'));
  const responses = [initAnswers(), { pm2Process: 6 }];
  const client = {
    execCommand: async (command) => command === 'pm2 list'
      ? { code: 0, stdout: 'LISTA' }
      : { code: 0, stdout: jlist([{ id: 6, name: 'api' }]) },
    disconnect: async () => {},
  };
  try {
    await runInit({
      cwd: root, prompt: async () => responses.shift(),
      clientFactory: async () => client, writeOutput: () => {},
    });
    const config = JSON.parse(await fs.readFile(path.join(root, '.jw'), 'utf8'));
    assert.deepEqual(config.pm2, { process: 6 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
