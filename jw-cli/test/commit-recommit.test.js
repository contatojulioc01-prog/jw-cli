const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { runCommit } = require('../src/commands/commit');

test('jw commit -r força recommit de todos os arquivos mesmo com alterações pendentes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-recommit-flag-'));
  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({ deployPath: ['.'] }));
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({ lastCommit: null, commits: [] }));
    await fs.writeFile(path.join(root, 'app.js'), 'console.log(1);');
    await fs.writeFile(path.join(root, 'utils.js'), 'console.log(2);');

    // Primeiro commit normal
    const c1 = await runCommit('primeiro commit', { cwd: root, uuid: () => 'c1' });
    assert.equal(c1.id, 'c1');
    assert.equal(c1.changes.added.length, 2);

    // Agora jw commit -r sem alterar nada no disco
    const c2 = await runCommit(undefined, { cwd: root, recommit: true, uuid: () => 'c2' });
    assert.ok(c2, 'Commit forçado retornado');
    assert.equal(c2.id, 'c2');
    assert.equal(c2.recommit, true);
    // No recommit, todos os arquivos existentes entram como added
    assert.equal(c2.changes.added.length, 2);
    assert.deepEqual(c2.changes.added.sort(), ['app.js', 'utils.js']);

    const state = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
    assert.equal(state.commits.length, 2);
    assert.equal(state.lastCommit, 'c2');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('jw commit sem alterações e sem flag -r realiza recommit automático de tudo na pasta path', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-recommit-auto-'));
  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({ deployPath: ['src'] }));
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({ lastCommit: null, commits: [] }));
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(path.join(root, 'src', 'index.js'), 'console.log("ok");');
    await fs.writeFile(path.join(root, 'src', 'config.json'), '{}');

    // Primeiro commit
    const c1 = await runCommit('commit 1', { cwd: root, uuid: () => 'c1' });
    assert.equal(c1.id, 'c1');
    assert.equal(c1.changes.added.length, 2);

    // Sem modificar nenhum arquivo, rodar jw commit comum (sem flag -r)
    const c2 = await runCommit('recommit automático', { cwd: root, uuid: () => 'c2' });
    assert.ok(c2, 'Commit deve ter sido gerado mesmo sem alterações manuais');
    assert.equal(c2.id, 'c2');
    assert.equal(c2.message, 'recommit automático');
    assert.equal(c2.recommit, true);
    assert.equal(c2.changes.added.length, 2);
    assert.deepEqual(c2.changes.added.sort(), ['src/config.json', 'src/index.js']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

