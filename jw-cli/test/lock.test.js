const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createLockPayload,
  isLockExpired,
  acquireDeployLock,
  releaseDeployLock,
  getLockFilePath,
} = require('../src/lib/lock');

test('lock: createLockPayload gera metadados corretos com expiração', () => {
  const now = new Date('2026-11-09T10:00:00.000Z');
  const payload = createLockPayload({ server: 'producao' }, { now, leaseMs: 10 * 60 * 1000 });

  assert.equal(payload.environment, 'producao');
  assert.equal(payload.startedAt, '2026-11-09T10:00:00.000Z');
  assert.equal(payload.leaseExpiresAt, '2026-11-09T10:10:00.000Z');
  assert.ok(payload.lockedBy.includes('@'));
});

test('lock: isLockExpired identifica locks válidos e expirados', () => {
  const activeLock = {
    leaseExpiresAt: '2026-11-09T10:15:00.000Z',
  };
  const beforeExpiry = new Date('2026-11-09T10:10:00.000Z');
  const afterExpiry = new Date('2026-11-09T10:15:01.000Z');

  assert.equal(isLockExpired(activeLock, beforeExpiry), false);
  assert.equal(isLockExpired(activeLock, afterExpiry), true);
  assert.equal(isLockExpired(null), true);
});

test('lock: acquireDeployLock bloqueia se houver lock ativo de outro usuário', async () => {
  const existingLock = {
    lockedBy: 'outro_dev@workstation',
    startedAt: '2026-11-09T10:00:00.000Z',
    leaseExpiresAt: '2026-11-09T10:15:00.000Z',
  };

  const client = {
    downloadBuffer: async () => Buffer.from(JSON.stringify(existingLock)),
    uploadFile: async () => {},
  };

  const now = new Date('2026-11-09T10:05:00.000Z');

  await assert.rejects(
    () => acquireDeployLock(client, { server: 'prod' }, '/var/www', { now }),
    /Deploy bloqueado: Servidor em atualização por "outro_dev@workstation"/
  );
});

test('lock: acquireDeployLock permite sobrescrever se for passado force=true', async () => {
  const existingLock = {
    lockedBy: 'outro_dev@workstation',
    startedAt: '2026-11-09T10:00:00.000Z',
    leaseExpiresAt: '2026-11-09T10:15:00.000Z',
  };

  let uploaded = null;
  const client = {
    downloadBuffer: async () => Buffer.from(JSON.stringify(existingLock)),
    uploadFile: async (content, target) => {
      uploaded = { content, target };
    },
  };

  const now = new Date('2026-11-09T10:05:00.000Z');
  const result = await acquireDeployLock(client, { server: 'prod' }, '/var/www', { now, force: true });

  assert.ok(result);
  assert.equal(uploaded.target, '/var/www/.jwdeploy.lock');
});

test('lock: acquireDeployLock renova automaticamente se o lock anterior estiver expirado', async () => {
  const expiredLock = {
    lockedBy: 'dev_antigo@workstation',
    startedAt: '2026-11-09T08:00:00.000Z',
    leaseExpiresAt: '2026-11-09T08:15:00.000Z',
  };

  let uploaded = null;
  const client = {
    downloadBuffer: async () => Buffer.from(JSON.stringify(expiredLock)),
    uploadFile: async (content, target) => {
      uploaded = { content, target };
    },
  };

  const now = new Date('2026-11-09T10:00:00.000Z');
  const result = await acquireDeployLock(client, { server: 'prod' }, '/var/www', { now });

  assert.ok(result);
  assert.equal(uploaded.target, '/var/www/.jwdeploy.lock');
});

test('lock: releaseDeployLock deleta o arquivo de lock remoto', async () => {
  let deletedPath = null;
  const client = {
    deleteFile: async (target) => {
      deletedPath = target;
    },
  };

  await releaseDeployLock(client, '/var/www');
  assert.equal(deletedPath, '/var/www/.jwdeploy.lock');
});

