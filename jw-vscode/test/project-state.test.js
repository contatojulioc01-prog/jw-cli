const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const {
  describeBackup, describePm2, globalConfigPath, pendingCommitCount, readProjectState,
} = require('../src/project-state');
const {
  cleanAnsi, installedWindowsCli, shellQuote,
} = require('../src/jw-runner');

function temporaryDirectory(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name));
}

test('readProjectState resume servidor, destino, PM2 e commits pendentes', () => {
  const root = temporaryDirectory('jw-vscode-project-');
  const global = temporaryDirectory('jw-vscode-global-');
  fs.mkdirSync(path.join(root, '.jwdata'));
  fs.writeFileSync(path.join(root, '.jw'), JSON.stringify({
    server: 'produção',
    deployFolder: 'api',
    remote: { remotePath: '/home/deploys', os: 'linux' },
    pm2: { process: 7 },
    backup: { enabled: true, folder: 'backups', format: 'tar.gz' },
  }));
  fs.writeFileSync(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
    commits: [
      { id: '1', pushed: true },
      { id: '2', pushed: false },
      { id: '3', pushed: false },
    ],
  }));
  fs.writeFileSync(path.join(global, 'config.json'), JSON.stringify({
    version: 1,
    servers: [{ name: 'produção' }, { name: 'homologação' }],
  }));

  const state = readProjectState(root, { JW_CONFIG_HOME: global });
  assert.equal(state.initialized, true);
  assert.equal(state.server, 'produção');
  assert.deepEqual(state.servers, ['produção']);
  assert.equal(state.destination, '/home/deploys/api');
  assert.equal(state.os, 'produção: linux');
  assert.equal(state.pm2, 'Processo 7');
  assert.equal(state.backup, 'Ativado · backups · tar.gz');
  assert.equal(state.pendingCommits, 2);
  assert.equal(state.globalServers, 2);
});

test('readProjectState reconhece projeto ainda não inicializado', () => {
  const root = temporaryDirectory('jw-vscode-empty-');
  const state = readProjectState(root, { JW_CONFIG_HOME: root });
  assert.equal(state.hasWorkspace, true);
  assert.equal(state.initialized, false);
});

test('readProjectState mostra o caminho remoto de cada servidor selecionado', () => {
  const root = temporaryDirectory('jw-vscode-multi-project-');
  const global = temporaryDirectory('jw-vscode-multi-global-');
  fs.mkdirSync(path.join(root, '.jwdata'));
  fs.writeFileSync(path.join(root, '.jw'), JSON.stringify({
    servers: ['produção', 'homologação'],
    deployFolder: 'api',
    remoteByServer: {
      produção: { remotePath: '/apps/prod' },
      homologação: { remotePath: '/apps/hml' },
    },
    pm2ByServer: {
      produção: { process: 7 },
      homologação: { startArguments: 'dotnet --name Api -- Api.dll' },
    },
  }));
  fs.writeFileSync(path.join(root, '.jwdata', 'state.json'), JSON.stringify({ commits: [] }));
  fs.writeFileSync(path.join(global, 'config.json'), JSON.stringify({
    version: 1,
    servers: [
      { name: 'produção', os: 'linux' },
      { name: 'homologação', os: 'linux' },
    ],
  }));

  const state = readProjectState(root, { JW_CONFIG_HOME: global });
  assert.equal(state.server, 'produção, homologação');
  assert.equal(state.destination, 'produção: /apps/prod/api · homologação: /apps/hml/api');
  assert.equal(state.os, 'produção: linux · homologação: linux');
  assert.equal(state.pm2,
    'produção: Processo 7 · homologação: Será criado no primeiro deploy');
});

test('helpers descrevem PM2, commits e caminhos globais', () => {
  assert.equal(describeBackup({ enabled: false }), 'Desativado');
  assert.equal(describeBackup(), 'Ativado · BKP · tar.gz');
  assert.equal(describePm2({ startArguments: 'ecosystem.config.js' }), 'Será criado no primeiro deploy');
  assert.equal(describePm2(), 'Não configurado');
  assert.equal(pendingCommitCount({ commits: [{ pushed: false }, { pushed: true }] }), 1);
  assert.equal(globalConfigPath({ APPDATA: 'C:\\Users\\Teste\\AppData\\Roaming' }),
    path.join('C:\\Users\\Teste\\AppData\\Roaming', 'jw', 'config.json'));
});

test('runner limpa cores, escapa argumentos e detecta instalação Windows', () => {
  assert.equal(cleanAnsi('\u001b[31mErro\u001b[0m'), 'Erro');
  assert.equal(shellQuote("Correção d'água", 'win32'), "'Correção d''água'");
  const root = temporaryDirectory('jw-vscode-install-');
  const install = path.join(root, 'Programs', 'JW CLI');
  fs.mkdirSync(path.join(install, 'app', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(install, 'node.exe'), '');
  fs.writeFileSync(path.join(install, 'app', 'bin', 'jw.js'), '');
  const cli = installedWindowsCli({ LOCALAPPDATA: root });
  assert.equal(cli.shell, false);
  assert.equal(cli.prefix.length, 1);
});
