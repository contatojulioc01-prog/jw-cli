const path = require('path');
const { randomUUID } = require('crypto');
const { joinRemote } = require('./backup');
const { logInfo, logSuccess, logWarn } = require('./logger');
const { appendDeploy, readManifest } = require('./manifest');
const { parseBackupDate } = require('./prune');
const { resolveBackup, restoreBackup } = require('./restore');

async function findLatestBackupFile(remoteClient, config) {
  const backupDirectory = joinRemote(config.remote.remotePath, config.backup.folder);
  try {
    const entries = await remoteClient.list(backupDirectory);
    const valid = entries
      .filter((entry) => entry.type !== 'directory')
      .map((entry) => ({ entry, date: parseBackupDate(entry.name) }))
      .filter(({ date }) => date !== null)
      .sort((left, right) => left.date - right.date);
    if (valid.length === 0) return null;
    return joinRemote(backupDirectory, valid[valid.length - 1].entry.name);
  } catch {
    return null;
  }
}

async function resolveRollbackTarget(remoteClient, config, state, serverName) {
  // 1. Tenta identificar através do estado local gravado no último push do servidor
  const serverPush = (serverName && state && state.lastPushes && state.lastPushes[serverName])
    || (state && state.lastPush);
  if (serverPush && serverPush.backupFile) {
    try {
      return {
        backupFile: await resolveBackup(remoteClient, config, serverPush.backupFile),
        commitIds: serverPush.commitIds || [],
        source: 'state',
      };
    } catch {
      // continua para a próxima tentativa se o arquivo não existir mais
    }
  }

  // 2. Tenta identificar através do manifesto remoto deploy-manifest.json
  try {
    const manifest = await readManifest(remoteClient, config);
    if (Array.isArray(manifest.deploys) && manifest.deploys.length > 0) {
      // Procura o último deploy com backupFile válido
      const lastDeploy = [...manifest.deploys].reverse().find((d) => d.backupFile);
      if (lastDeploy) {
        return {
          backupFile: await resolveBackup(remoteClient, config, lastDeploy.backupFile),
          commitIds: lastDeploy.commitIds || [],
          source: 'manifest',
        };
      }
    }
  } catch {
    // continua se não houver manifesto legível
  }

  // 3. Fallback: seleciona o backup mais recente existente na pasta de backups
  const latest = await findLatestBackupFile(remoteClient, config);
  if (latest) {
    return {
      backupFile: latest,
      commitIds: [],
      source: 'directory',
    };
  }

  throw new Error('Nenhum backup encontrado no servidor para realizar o rollback.');
}

function deployActor(config) {
  const os = require('os');
  return (config.identity && config.identity.name)
    || process.env.JW_DEPLOY_USER
    || os.userInfo().username;
}

async function executeRollback(remoteClient, config, state, options = {}) {
  const serverName = options.serverName || config.server;
  const target = await resolveRollbackTarget(remoteClient, config, state, serverName);
  const targetName = path.posix.basename(target.backupFile);

  if (options.dryRun) {
    logWarn('DRY RUN: nenhuma alteração será feita no servidor.');
    if (serverName) logInfo(`Servidor: ${serverName}`);
    logInfo(`Backup que seria restaurado: ${target.backupFile}`);
    return { dryRun: true, targetBackup: target.backupFile, server: serverName };
  }

  let pm2Stopped = false;
  const processCode = config.pm2 && config.pm2.process;
  if (processCode && config.remote.protocol === 'ssh') {
    logInfo(`Parando processo PM2 antes do rollback: ${processCode}`);
    await remoteClient.execCommand(`pm2 stop ${processCode}`);
    pm2Stopped = true;
  }

  logInfo(`Restaurando backup anterior: ${targetName}...`);
  const result = await (options.restorer || restoreBackup)(remoteClient, config, target.backupFile, options);
  logSuccess(`Arquivos restaurados a partir de: ${targetName}`);
  logInfo(`Backup de segurança gerado: ${path.posix.basename(result.safetyBackup)}`);

  // Registra no manifesto remoto
  try {
    await appendDeploy(remoteClient, config, {
      id: options.uuid ? options.uuid() : randomUUID(),
      date: new Date().toISOString(),
      commitMessages: [`ROLLBACK para ${targetName}`],
      backupFile: path.posix.basename(result.safetyBackup),
      filesUploaded: 0,
      filesDeleted: 0,
      protocol: config.remote.protocol,
      deployedBy: deployActor(config),
    });
  } catch (manifestError) {
    logWarn(`Aviso: não foi possível registrar rollback no manifesto: ${manifestError.message}`);
  }

  // Reverte commits pendentes no estado local
  let nextState = state;
  if (state && Array.isArray(state.commits)) {
    const rolledBackIds = new Set(target.commitIds);
    nextState = {
      ...state,
      commits: state.commits.map((commit) => {
        if (rolledBackIds.size > 0 && !rolledBackIds.has(commit.id)) return commit;
        const pushedTo = Array.isArray(commit.pushedTo)
          ? commit.pushedTo.filter((name) => name.toLowerCase() !== String(serverName).toLowerCase())
          : [];
        return { ...commit, pushedTo, pushed: false };
      }),
    };
    if (serverName && nextState.lastPushes) {
      delete nextState.lastPushes[serverName];
    }
  }

  if (processCode && pm2Stopped && config.remote.protocol === 'ssh') {
    logInfo(`Reiniciando processo PM2: ${processCode}`);
    await remoteClient.execCommand(`pm2 restart ${processCode}`);
  }

  return {
    restoredBackup: target.backupFile,
    safetyBackup: result.safetyBackup,
    server: serverName,
    nextState,
  };
}

module.exports = {
  executeRollback,
  findLatestBackupFile,
  resolveRollbackTarget,
};
