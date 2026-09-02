const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { filterIgnoredSnapshot } = require('../src/lib/scanner');

test('remove do snapshot anterior arquivos adicionados ao .jwignore', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-ignore-snapshot-'));
  await fs.writeFile(path.join(root, '.jwignore'), 'dist/\nconfig/local.json\n', 'utf8');
  const filtered = await filterIgnoredSnapshot(root, {
    'dist/app.js': 'a',
    'config/local.json': 'b',
    'src/index.js': 'c',
  });
  assert.deepEqual(filtered, { 'src/index.js': 'c' });
  await fs.rm(root, { recursive: true, force: true });
});
