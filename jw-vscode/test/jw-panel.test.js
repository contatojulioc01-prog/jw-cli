const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { addIgnorePattern, buildChangeTree, folderPattern, isIgnoredPath, normalizeItemPath } = require('../src/jw-panel');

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

test('buildChangeTree agrupa arquivos em arvore com compactacao de pastas', () => {
  const changes = [
    { path: 'project/HelpDesk.Server/wwwroot/frontend/index.html', status: 'M' },
    { path: 'project/HelpDesk.Server/wwwroot/frontend/main-F5J6LXVI.js', status: 'D' },
    { path: 'project/HelpDesk.Server/wwwroot/frontend/main-U72YWK7H.js', status: 'A' },
    { path: 'project/HelpDesk.Server/Program.cs', status: 'M' },
    { path: 'project/HelpDesk.Web/src/app/core/services/ai-terminal-agent.service.ts', status: 'M' },
    { path: 'README.md', status: 'M' },
  ];

  const tree = buildChangeTree(changes, { compact: true });

  // Top level has 1 dir (project) and 1 file (README.md)
  assert.equal(tree.length, 2);
  assert.equal(tree[0].name, 'project');
  assert.equal(tree[0].type, 'dir');
  assert.equal(tree[0].changeCount, 5);
  assert.equal(tree[1].name, 'README.md');
  assert.equal(tree[1].type, 'file');

  // Under project: HelpDesk.Server and compacted HelpDesk.Web \ src \ app \ core \ services
  const projectChildren = tree[0].allChildren;
  assert.equal(projectChildren.length, 2);

  const serverDir = projectChildren[0];
  assert.equal(serverDir.name, 'HelpDesk.Server');
  assert.equal(serverDir.changeCount, 4);
  assert.equal(serverDir.allChildren.length, 2); // wwwroot \ frontend and Program.cs
  assert.equal(serverDir.allChildren[0].name, 'wwwroot \\ frontend');
  assert.equal(serverDir.allChildren[0].changeCount, 3);
  assert.equal(serverDir.allChildren[1].name, 'Program.cs');

  const webDir = projectChildren[1];
  assert.equal(webDir.name, 'HelpDesk.Web \\ src \\ app \\ core \\ services');
  assert.equal(webDir.changeCount, 1);
  assert.equal(webDir.allChildren.length, 1);
  assert.equal(webDir.allChildren[0].name, 'ai-terminal-agent.service.ts');
});

