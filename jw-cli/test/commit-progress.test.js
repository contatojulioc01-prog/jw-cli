const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { runCommit } = require('../src/commands/commit');

test('commit atualiza o progresso conforme calcula os arquivos', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-commit-progress-'));
  const events = [];
  const progress = {
    start: (total) => events.push(`start ${total}`),
    update: (current) => events.push(`update ${current}`),
    finish: () => events.push('finish'),
    stop: () => events.push('stop'),
  };
  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({ deployPath: ['.'] }));
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({ lastCommit: null, commits: [] }));
    await fs.writeFile(path.join(root, 'app.js'), 'console.log(1);');

    await runCommit('primeiro', { cwd: root, progress, uuid: () => 'commit-progress' });

    assert.deepEqual(events, ['start 1', 'update 1', 'finish']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('commit sem mensagem usa a mensagem padrão', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-commit-sem-mensagem-'));
  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({ deployPath: ['.'] }));
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({ lastCommit: null, commits: [] }));
    await fs.writeFile(path.join(root, 'app.js'), 'console.log(1);');

    const commit = await runCommit(undefined, { cwd: root, uuid: () => 'commit-sem-mensagem' });

    assert.equal(commit.message, 'Commit sem mensagem');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
