const assert = require('node:assert/strict');
const test = require('node:test');
const { pruneBackups } = require('../src/lib/prune');

function createMockClient(files = []) {
  const fileStore = new Map(files.map((file) => [file.path || file.name, file]));
  return {
    async list(directory) {
      const prefix = directory.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
      const results = [];
      for (const [fullPath, meta] of fileStore.entries()) {
        const norm = fullPath.replace(/\\/g, '/');
        if (norm.startsWith(prefix)) {
          const rest = norm.slice(prefix.length);
          if (!rest.includes('/')) {
            results.push({
              name: rest,
              type: meta.type || 'file',
            });
          }
        }
      }
      return results;
    },
    async deleteFile(targetPath) {
      const norm = targetPath.replace(/\\/g, '/');
      fileStore.delete(norm);
    },
    store: fileStore,
  };
}

test('pruneBackups: mantém o único backup existente mesmo se tiver mais de 7 dias', async () => {
  const config = {
    remote: { remotePath: '/apps/my-app' },
    backup: { folder: 'BKP' },
  };

  // Backup com 10 dias de idade
  const client = createMockClient([
    { name: 'backup_20261025_100000.tar.gz', path: '/apps/my-app/BKP/backup_20261025_100000.tar.gz' },
  ]);

  const now = new Date('2026-11-04T10:00:00Z');
  const result = await pruneBackups(client, config, '7d', { keepAtLeast: 1, now });

  assert.equal(result.totalFound, 1);
  assert.equal(result.candidates.length, 0, 'Não deve marcar o único backup para exclusão');
  assert.equal(result.deleted.length, 0, 'Nenhum backup deve ser excluído');
  assert.equal(result.kept, 1, 'Deve manter exatamente 1 backup');
  assert.equal(client.store.size, 1);
});

test('pruneBackups: exclui backup com mais de 7 dias somente após a existência de um backup mais novo', async () => {
  const config = {
    remote: { remotePath: '/apps/my-app' },
    backup: { folder: 'BKP' },
  };

  // 1 backup antigo (10 dias) e 1 backup recente (hoje)
  const client = createMockClient([
    { name: 'backup_20261025_100000.tar.gz', path: '/apps/my-app/BKP/backup_20261025_100000.tar.gz' },
    { name: 'backup_20261104_090000.tar.gz', path: '/apps/my-app/BKP/backup_20261104_090000.tar.gz' },
  ]);

  const now = new Date('2026-11-04T10:00:00Z');
  const result = await pruneBackups(client, config, '7d', { keepAtLeast: 1, now });

  assert.equal(result.totalFound, 2);
  assert.equal(result.deleted.length, 1, 'Deve excluir o backup antigo');
  assert.equal(result.kept, 1, 'Deve manter o backup mais recente');
  assert.ok(client.store.has('/apps/my-app/BKP/backup_20261104_090000.tar.gz'), 'O backup novo deve permanecer');
  assert.ok(!client.store.has('/apps/my-app/BKP/backup_20261025_100000.tar.gz'), 'O backup antigo deve ser removido');
});

test('pruneBackups: com múltiplos backups com mais de 7 dias, remove os antigos e preserva o mais recente', async () => {
  const config = {
    remote: { remotePath: '/apps/my-app' },
    backup: { folder: 'BKP' },
  };

  // 3 backups, todos com mais de 7 dias
  const client = createMockClient([
    { name: 'backup_20261010_100000.tar.gz', path: '/apps/my-app/BKP/backup_20261010_100000.tar.gz' },
    { name: 'backup_20261015_100000.tar.gz', path: '/apps/my-app/BKP/backup_20261015_100000.tar.gz' },
    { name: 'backup_20261020_100000.tar.gz', path: '/apps/my-app/BKP/backup_20261020_100000.tar.gz' },
  ]);

  const now = new Date('2026-11-04T10:00:00Z');
  const result = await pruneBackups(client, config, '7d', { keepAtLeast: 1, now });

  assert.equal(result.totalFound, 3);
  assert.equal(result.deleted.length, 2, 'Deve remover os 2 mais antigos');
  assert.equal(result.kept, 1, 'Deve preservar pelo menos 1 backup (o mais novo entre eles)');
  assert.ok(client.store.has('/apps/my-app/BKP/backup_20261020_100000.tar.gz'), 'O mais recente dos 3 deve permanecer');
});

test('pruneBackups: nenhum backup é excluído se todos tiverem menos de 7 dias', async () => {
  const config = {
    remote: { remotePath: '/apps/my-app' },
    backup: { folder: 'BKP' },
  };

  // 2 backups recentes (1 e 2 dias atrás)
  const client = createMockClient([
    { name: 'backup_20261102_100000.tar.gz', path: '/apps/my-app/BKP/backup_20261102_100000.tar.gz' },
    { name: 'backup_20261103_100000.tar.gz', path: '/apps/my-app/BKP/backup_20261103_100000.tar.gz' },
  ]);

  const now = new Date('2026-11-04T10:00:00Z');
  const result = await pruneBackups(client, config, '7d', { keepAtLeast: 1, now });

  assert.equal(result.deleted.length, 0);
  assert.equal(result.kept, 2);
  assert.equal(client.store.size, 2);
});

