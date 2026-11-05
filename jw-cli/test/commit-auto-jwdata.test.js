const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { runCommit } = require('../src/commands/commit');

test('jw commit cria a pasta .jwdata automaticamente quando existe .jw no projeto', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-auto-data-'));
  try {
    // Cria apenas o arquivo .jw e um arquivo de código, SEM criar a pasta .jwdata
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({ deployPath: ['.'] }));
    await fs.writeFile(path.join(root, 'index.js'), 'console.log("hello world");');

    // Confirma previamente que .jwdata NÃO existe
    await assert.rejects(fs.access(path.join(root, '.jwdata')), { code: 'ENOENT' });

    // Executa jw commit
    const commit = await runCommit('feat: commit inicial sem reinicializar', {
      cwd: root,
      uuid: () => 'auto-jwdata-uuid',
    });

    // Verifica que o commit foi executado com sucesso
    assert.ok(commit, 'Commit deve ser retornado');
    assert.equal(commit.id, 'auto-jwdata-uuid');
    assert.equal(commit.message, 'feat: commit inicial sem reinicializar');
    assert.equal(commit.changes.added.length, 1);

    // Verifica que a pasta .jwdata foi criada automaticamente
    const dataDirStat = await fs.stat(path.join(root, '.jwdata'));
    assert.ok(dataDirStat.isDirectory(), '.jwdata deve ser um diretório');

    // Verifica que state.json existe e contém o commit registrado
    const stateRaw = await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8');
    const state = JSON.parse(stateRaw);
    assert.equal(state.lastCommit, 'auto-jwdata-uuid');
    assert.equal(state.commits.length, 1);
    assert.equal(state.commits[0].id, 'auto-jwdata-uuid');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('jw commit falha e não cria .jwdata se .jw não existir', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-no-config-'));
  try {
    await fs.writeFile(path.join(root, 'index.js'), 'console.log("hello");');

    await assert.rejects(
      runCommit('tentativa sem .jw', { cwd: root }),
      /Projeto não inicializado\. Execute `jw init` primeiro\./
    );

    // Garante que .jwdata não foi criada
    await assert.rejects(fs.access(path.join(root, '.jwdata')), { code: 'ENOENT' });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('jw commit cria .jwdata mesmo se não houver alterações a commitar', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-no-changes-'));
  try {
    // Apenas .jw e sem outros arquivos a publicar (diretório limpo)
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({ deployPath: ['.'] }));

    const commit = await runCommit('sem arquivos', { cwd: root });
    assert.equal(commit, null, 'Diretório limpo não deve gerar commit');

    // Ainda assim, .jwdata deve ter sido criada
    const dataDirStat = await fs.stat(path.join(root, '.jwdata'));
    assert.ok(dataDirStat.isDirectory(), '.jwdata deve ter sido criada');

    const stateRaw = await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8');
    const state = JSON.parse(stateRaw);
    assert.deepEqual(state, { lastCommit: null, commits: [] });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

