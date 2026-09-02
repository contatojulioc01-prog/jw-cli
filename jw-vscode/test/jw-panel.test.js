const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { addIgnorePattern, folderPattern, isIgnoredPath, normalizeItemPath } = require('../src/jw-panel');

test('normaliza caminhos e calcula padrão da pasta', () => {
  assert.equal(normalizeItemPath('backend\\public\\index.html'), 'backend/public/index.html');
  assert.equal(folderPattern('backend/public/index.html'), 'backend/public/');
  assert.equal(folderPattern('index.html'), null);
});

test('adiciona uma entrada única ao .jwignore', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-ignore-'));
  fs.writeFileSync(path.join(root, '.jwignore'), 'node_modules/\n', 'utf8');
  assert.equal(addIgnorePattern(root, 'dist/output.js'), true);
  assert.equal(addIgnorePattern(root, 'dist/output.js'), false);
  assert.equal(fs.readFileSync(path.join(root, '.jwignore'), 'utf8'), 'node_modules/\ndist/output.js\n');
  fs.rmSync(root, { recursive: true, force: true });
});

test('filtra caminhos usando padrões comuns do .jwignore', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-ignore-filter-'));
  fs.writeFileSync(path.join(root, '.jwignore'), 'dist/\n*.log\n!keep.log\n', 'utf8');
  assert.equal(isIgnoredPath(root, 'dist/app.js'), true);
  assert.equal(isIgnoredPath(root, 'logs/error.log'), true);
  assert.equal(isIgnoredPath(root, 'keep.log'), false);
  assert.equal(isIgnoredPath(root, 'src/index.js'), false);
  fs.rmSync(root, { recursive: true, force: true });
});
