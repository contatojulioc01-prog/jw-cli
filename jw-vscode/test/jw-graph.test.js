const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { changeCount, readCommitHistory, wasPushed } = require('../src/jw-graph');

test('carrega o histórico JW do commit mais recente para o mais antigo', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-graph-'));
  fs.mkdirSync(path.join(root, '.jwdata'));
  fs.writeFileSync(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
    commits: [{ id: 'primeiro' }, { id: 'ultimo' }],
  }));
  assert.deepEqual(readCommitHistory(root).map((commit) => commit.id), ['ultimo', 'primeiro']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('resume alterações e publicação para o grafo', () => {
  assert.equal(changeCount({
    changes: { added: ['a'], modified: ['b', 'c'], deleted: ['d'] },
  }), 4);
  assert.equal(wasPushed({ pushed: true }), true);
  assert.equal(wasPushed({ pushedAt: '2026-08-27T12:00:00Z' }), true);
  assert.equal(wasPushed({ pushed: false }), false);
});
