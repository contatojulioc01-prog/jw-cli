const path = require('path');
const os = require('os');
const { logInfo, logWarn } = require('./logger');

const LOCK_FILE_NAME = '.jwdeploy.lock';
const DEFAULT_LEASE_MS = 15 * 60 * 1000; // 15 minutos

function getLockFilePath(deployRoot) {
  return path.posix.join(String(deployRoot).replace(/\\/g, '/'), LOCK_FILE_NAME);
}

function createLockPayload(config, options = {}) {
  const user = process.env.USERNAME || process.env.USER || os.userInfo().username || 'desconhecido';
  const hostname = os.hostname();
  const now = options.now ? (typeof options.now === 'function' ? options.now() : options.now) : new Date();
  const startedAt = (now instanceof Date ? now : new Date(now)).toISOString();
  const leaseMs = Number(options.leaseMs || (config && config.deployLock && config.deployLock.leaseMs) || DEFAULT_LEASE_MS);
  const leaseExpiresAt = new Date(new Date(startedAt).getTime() + leaseMs).toISOString();

  return {
    lockedBy: `${user}@${hostname}`,
    startedAt,
    leaseExpiresAt,
    environment: (config && config.server) || 'default',
    processId: process.pid,
  };
}

async function checkRemoteLock(client, lockPath) {
  try {
    if (typeof client.downloadBuffer === 'function') {
      const buffer = await client.downloadBuffer(lockPath);
      if (buffer && buffer.length > 0) {
        return JSON.parse(buffer.toString('utf8'));
      }
    }
  } catch (error) {
    // Se o arquivo não existir ou não puder ser lido, tratamos como ausência de lock
  }
  return null;
}

function isLockExpired(lockData, now = new Date()) {
  if (!lockData || !lockData.leaseExpiresAt) return true;
  const expiryTime = new Date(lockData.leaseExpiresAt).getTime();
  const currentTime = (now instanceof Date ? now : new Date(now)).getTime();
  return currentTime >= expiryTime;
}

async function acquireDeployLock(client, config, deployRoot, options = {}) {
  if (config && config.deployLock && config.deployLock.enabled === false) {
    return null;
  }

  const lockPath = getLockFilePath(deployRoot);
  const existingLock = await checkRemoteLock(client, lockPath);
  const now = options.now ? (typeof options.now === 'function' ? options.now() : options.now) : new Date();

  if (existingLock && !isLockExpired(existingLock, now)) {
    if (!options.force) {
      const diffMinutes = Math.max(
        1,
        Math.ceil((new Date(existingLock.leaseExpiresAt).getTime() - (now instanceof Date ? now : new Date(now)).getTime()) / 60000)
      );
      throw new Error(
        `Deploy bloqueado: Servidor em atualização por "${existingLock.lockedBy}" desde ${existingLock.startedAt}. O bloqueio expira em ~${diffMinutes} minuto(s). Use --force-lock se tiver certeza.`
      );
    }
    logWarn(`Aviso: Forçando liberação do lock existente de "${existingLock.lockedBy}".`);
  }

  const payload = createLockPayload(config, { ...options, now });
  const contentBuffer = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');

  await client.uploadFile(contentBuffer, lockPath);
  logInfo(`Deploy lock adquirido com sucesso para ${payload.lockedBy}.`);
  return { lockPath, payload };
}

async function releaseDeployLock(client, deployRoot) {
  const lockPath = getLockFilePath(deployRoot);
  try {
    if (typeof client.deleteFile === 'function') {
      await client.deleteFile(lockPath);
      logInfo('Deploy lock liberado.');
    }
  } catch (error) {
    logWarn(`Aviso: Falha ao liberar deploy lock em ${lockPath}: ${error.message}`);
  }
}

module.exports = {
  LOCK_FILE_NAME,
  DEFAULT_LEASE_MS,
  getLockFilePath,
  createLockPayload,
  isLockExpired,
  checkRemoteLock,
  acquireDeployLock,
  releaseDeployLock,
};

