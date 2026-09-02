const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { lastSnapshot, parseStatus, textContents } = require('../src/jw-scm');

test('interpreta arquivos adicionados, modificados e excluidos do status JW', () => {
  assert.deepEqual(parseStatus(`
Alterações locais:
  M  backend/index.js
  A  backend/novo arquivo.js
  D  backend/antigo.js
`), [
    { status: 'D', path: 'backend/antigo.js' },
    { status: 'M', path: 'backend/index.js' },
    { status: 'A', path: 'backend/novo arquivo.js' },
  ]);
});

test('carrega o snapshot do ultimo commit JW', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-scm-'));
  fs.mkdirSync(path.join(root, '.jwdata'));
  fs.writeFileSync(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
    lastCommit: 'commit-2',
    commits: [
      { id: 'commit-1', snapshot: { 'a.txt': 'a'.repeat(64) } },
      { id: 'commit-2', snapshot: { 'b.txt': 'b'.repeat(64) } },
    ],
  }));
  assert.deepEqual(lastSnapshot(root), { 'b.txt': 'b'.repeat(64) });
  fs.rmSync(root, { recursive: true, force: true });
});

test('nao tenta renderizar bytes binarios como texto', () => {
  assert.equal(textContents(Buffer.from([0, 1, 2])), 'Arquivo binário: visualização de conteúdo indisponível.\n');
  assert.equal(textContents(Buffer.from('teste')), 'teste');
});
