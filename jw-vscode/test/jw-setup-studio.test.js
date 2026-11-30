const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const {
  deleteGlobalServer,
  detectWorkspaceMetadata,
  listGlobalServersForUi,
  parseCliJsonOutput,
  saveProjectConfig,
  upsertGlobalServer,
} = require('../src/jw-setup-service');
const { JwSetupStudioPanel } = require('../src/jw-setup-panel');

test('jw-setup-service: cadastra, edita preservando senha e remove servidores globais', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-setup-srv-'));
  const env = { JW_CONFIG_HOME: tmpDir };

  try {
    const created = upsertGlobalServer({
      name: 'DEV',
      protocol: 'ssh',
      os: 'linux',
      host: '10.0.0.10',
      port: 22,
      user: 'deploy',
      authType: 'password',
      password: 'secret-password',
    }, env);

    assert.equal(created.name, 'DEV');
    assert.equal(created.hasPassword, true);
    assert.equal(created.password, undefined);

    // Edita sem informar nova senha -> preserva senha existente
    const updated = upsertGlobalServer({
      originalName: 'DEV',
      name: 'DEV-LINUX',
      protocol: 'ssh',
      os: 'linux',
      host: '10.0.0.11',
      port: 2222,
      user: 'deploy',
      authType: 'password',
      password: '',
    }, env);

    assert.equal(updated.name, 'DEV-LINUX');
    assert.equal(updated.host, '10.0.0.11');
    assert.equal(updated.port, 2222);
    assert.equal(updated.hasPassword, true);

    const raw = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf8'));
    assert.equal(raw.servers[0].auth.password, 'secret-password');

    const listed = listGlobalServersForUi(env);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].name, 'DEV-LINUX');

    const afterDelete = deleteGlobalServer('DEV-LINUX', env);
    assert.equal(afterDelete.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('jw-setup-service: detectWorkspaceMetadata identifica projeto Node.js em subpasta dist/server.js', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-detect-node-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({
      name: 'api-vendas',
      scripts: { build: 'tsc' },
    }));
    fs.writeFileSync(path.join(tmpDir, 'dist', 'server.js'), 'console.log("ok");');

    const meta = detectWorkspaceMetadata(tmpDir);
    assert.equal(meta.detectedType, 'node');
    assert.equal(meta.detectedEntry, 'server.js');
    assert.deepEqual(meta.suggestedDeployPath, ['dist']);
    assert.equal(meta.suggestedPreDeploy, 'npm run build');
    assert.equal(meta.suggestedNpmInstall, true);
    assert.ok(meta.pm2Suggestions.linux.includes('server.js --name'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('jw-setup-service: detectWorkspaceMetadata identifica ASP.NET Core via runtimeconfig + dll', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-detect-dotnet-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'publish'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'MinhaApi.csproj'), '<Project></Project>');
    fs.writeFileSync(path.join(tmpDir, 'publish', 'MinhaApi.runtimeconfig.json'), '{}');
    fs.writeFileSync(path.join(tmpDir, 'publish', 'MinhaApi.dll'), 'binary');

    const meta = detectWorkspaceMetadata(tmpDir);
    assert.equal(meta.detectedType, 'dotnet');
    assert.equal(meta.detectedEntry, 'MinhaApi.dll');
    assert.deepEqual(meta.suggestedDeployPath, ['publish']);
    assert.equal(meta.suggestedPreDeploy, 'dotnet publish -c Release -o publish');
    assert.ok(meta.pm2Suggestions.linux.includes('dotnet --name'));
    assert.ok(meta.pm2Suggestions.linux.includes('-- MinhaApi.dll'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('jw-setup-service: saveProjectConfig cria .jw, .jwignore e .jwdata/state.json com modos PM2 corretos', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-save-proj-'));
  try {
    const saved = saveProjectConfig(tmpDir, {
      servers: ['DEV', 'PROD'],
      deployPath: ['backend', 'public'],
      deployFolder: 'minha-api',
      manifestFile: 'jw-deploys.json',
      identity: { name: 'Julio' },
      backup: { enabled: true, folder: 'BKP', format: 'tar.gz' },
      preDeployCommands: ['npm run build'],
      postDeployCommands: ['npm i'],
      remoteByServer: {
        DEV: { remotePath: '/home/deploys' },
        PROD: { remotePath: 'C:/server' },
      },
      pm2ByServer: {
        DEV: { mode: 'create', startArguments: 'dist/server.js --name minha-api' },
        PROD: { mode: 'existing', process: 'minha-api-prod' },
      },
    });

    assert.deepEqual(saved.servers, ['DEV', 'PROD']);
    assert.deepEqual(saved.pm2ByServer.DEV, { startArguments: 'dist/server.js --name minha-api' });
    assert.deepEqual(saved.pm2ByServer.PROD, { process: 'minha-api-prod' });
    assert.equal(fs.existsSync(path.join(tmpDir, '.jw')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.jwignore')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.jwdata', 'state.json')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('jw-setup-service: parseCliJsonOutput extrai JSON mesmo com linhas anteriores', () => {
  const parsed = parseCliJsonOutput('Aviso qualquer\n{"ok":true,"freePorts":[5000,5001]}');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.freePorts, [5000, 5001]);
});

test('jw-setup-panel: HTML gerado contém script JavaScript sintaticamente válido', () => {
  const panel = new JwSetupStudioPanel({}, {}, () => null, () => {});
  const html = panel.html();
  const match = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(match && match[1], 'Script tag não encontrado no HTML');
  assert.doesNotThrow(() => {
    // Compila o script sem executá-lo para garantir ausência de erros de sintaxe/escape
    new Function(match[1]);
  });
});
