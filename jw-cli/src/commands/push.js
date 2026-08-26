const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { Command } = require('commander');
const { createBackup, formatTimestamp, joinRemote } = require('../lib/backup');
const { getDeployPaths, projectSnapshot } = require('../lib/deploy-paths');
const { computeDiff } = require('../lib/diff');
const { logError, logInfo, logSuccess, logWarn } = require('../lib/logger');
const { appendDeploy } = require('../lib/manifest');
const { loadConfig } = require('../lib/project-config');
const { loadState, saveState } = require('../lib/project-state');
const { getRemoteClient } = require('../lib/remote');

function safeRelativePath(filePath) {
  const normalized = String(filePath).replace(/\\/g, '/');
  if (!normalized || path.posix.isAbsolute(normalized) || normalized.split('/').includes('..')) {
    throw new Error(`caminho de commit inválido: ${filePath}`);
  }
  return normalized;
}

function remoteFilePath(remoteRoot, relativePath) {
  return path.posix.join(remoteRoot.replace(/\\/g, '/'), safeRelativePath(relativePath));
}

function collectPendingChanges(state, deployPaths = ['.']) {
  const pendingCommits = state.commits.filter((commit) => commit.pushed === false);
  if (pendingCommits.length === 0) return { pendingCommits, uploadFiles: [], deleteFiles: [], firstPush: false };

  const firstPush = !state.lastPush && !state.commits.some((commit) => commit.pushed === true);
  const lastPushedCommit = [...state.commits].reverse().find((commit) => commit.pushed === true);
  const latestPendingCommit = pendingCommits[pendingCommits.length - 1];
  const previous = projectSnapshot(firstPush ? {} : lastPushedCommit && lastPushedCommit.snapshot || {}, deployPaths);
  const current = projectSnapshot(latestPendingCommit.snapshot || {}, deployPaths);
  const diff = computeDiff(previous.hashes, current.hashes);
  const uploadRemotePaths = [...diff.added, ...diff.modified].sort();
  const deleteRemotePaths = diff.deleted.sort();
  const uploadFiles = uploadRemotePaths.map((remotePath) => safeRelativePath(current.sources[remotePath]));
  const deleteFiles = deleteRemotePaths.map((remotePath) => safeRelativePath(previous.sources[remotePath]));
  return {
    pendingCommits,
    uploadFiles,
    deleteFiles,
    uploadTargets: Object.fromEntries(uploadRemotePaths.map((remotePath) => [current.sources[remotePath], remotePath])),
    deleteTargets: Object.fromEntries(deleteRemotePaths.map((remotePath) => [previous.sources[remotePath], remotePath])),
    firstPush,
  };
}

async function preflightLocalFiles(cwd, uploadFiles) {
  for (const filePath of uploadFiles) {
    const localPath = path.resolve(cwd, ...filePath.split('/'));
    const relativeCheck = path.relative(path.resolve(cwd), localPath);
    if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) throw new Error(`caminho local inseguro: ${filePath}`);
    try {
      const stats = await fs.stat(localPath);
      if (!stats.isFile()) throw new Error('não é um arquivo');
    } catch (error) {
      throw new Error(`arquivo comprometido não está disponível para envio: ${filePath} (${error.message})`);
    }
  }
}

function relativeBackupPath(config, backupFile) {
  const root = config.remote.remotePath.replace(/\\/g, '/');
  const relative = path.posix.relative(root, backupFile.replace(/\\/g, '/'));
  return relative.startsWith('..') ? backupFile : relative;
}

function deployActor(config) {
  return config.identity && config.identity.name
    || process.env.JW_DEPLOY_USER
    || os.userInfo().username;
}

async function runPush(options = {}) {
  const cwd = options.cwd || process.cwd();
  const clientFactory = options.clientFactory || getRemoteClient;
  const backupCreator = options.backupCreator || createBackup;
  const manifestAppender = options.manifestAppender || appendDeploy;
  const config = await loadConfig(cwd);
  const state = await loadState(cwd);
  const plan = collectPendingChanges(state, getDeployPaths(config));

  if (plan.pendingCommits.length === 0) {
    logWarn('nada para enviar, rode jw commit primeiro');
    return null;
  }
  await preflightLocalFiles(cwd, plan.uploadFiles);

  if (options.dryRun) {
    const dateValue = options.now ? options.now() : new Date();
    const dateObject = dateValue instanceof Date ? dateValue : new Date(dateValue);
    const backupFile = joinRemote(
      config.remote.remotePath,
      config.backup.folder,
      `backup_${formatTimestamp(dateObject)}.${config.backup.format}`,
    );
    logWarn('DRY RUN: nenhuma conexão será realizada e nenhum arquivo será alterado.');
    logInfo(`Tipo de envio: ${plan.firstPush ? 'primeiro push completo' : 'push incremental'}`);
    logInfo(`Backup simulado: ${backupFile}`);
    logInfo(`Arquivos que seriam enviados (${plan.uploadFiles.length}):`);
    for (const filePath of plan.uploadFiles) {
      logInfo(`  + ${filePath} -> ${remoteFilePath(config.remote.remotePath, plan.uploadTargets[filePath])}`);
    }
    logInfo(`Arquivos que seriam removidos (${plan.deleteFiles.length}):`);
    for (const filePath of plan.deleteFiles) {
      logInfo(`  - ${remoteFilePath(config.remote.remotePath, plan.deleteTargets[filePath])}`);
    }
    return {
      dryRun: true,
      uploadedFiles: plan.uploadFiles,
      deletedFiles: plan.deleteFiles,
      backupFile,
      commitIds: plan.pendingCommits.map((commit) => commit.id),
      firstPush: plan.firstPush,
    };
  }

  let client;
  let backupFile;
  const uploadedFiles = [];
  const deletedFiles = [];
  try {
    client = await clientFactory(config);
    backupFile = await backupCreator(client, config);

    for (const filePath of plan.uploadFiles) {
      const localPath = path.resolve(cwd, ...filePath.split('/'));
      await client.uploadFile(localPath, remoteFilePath(config.remote.remotePath, plan.uploadTargets[filePath]));
      uploadedFiles.push(filePath);
    }
    for (const filePath of plan.deleteFiles) {
      await client.deleteFile(remoteFilePath(config.remote.remotePath, plan.deleteTargets[filePath]));
      deletedFiles.push(filePath);
    }

    const dateValue = options.now ? options.now() : new Date();
    const date = dateValue instanceof Date ? dateValue.toISOString() : new Date(dateValue).toISOString();
    const commitIds = plan.pendingCommits.map((commit) => commit.id);
    await manifestAppender(client, config, {
      id: options.uuid ? options.uuid() : randomUUID(),
      date,
      commitMessages: plan.pendingCommits.map((commit) => commit.message),
      backupFile: relativeBackupPath(config, backupFile),
      filesUploaded: uploadedFiles.length,
      filesDeleted: deletedFiles.length,
      protocol: config.remote.protocol,
      deployedBy: deployActor(config),
    });

    const pendingIds = new Set(commitIds);
    const nextState = {
      ...state,
      commits: state.commits.map((commit) => pendingIds.has(commit.id) ? { ...commit, pushed: true } : commit),
      lastPush: { date, backupFile, commitIds },
    };
    await saveState(cwd, nextState);

    logSuccess('Deploy concluído com sucesso.');
    logInfo(`Arquivos enviados: ${uploadedFiles.length}`);
    logInfo(`Arquivos deletados: ${deletedFiles.length}`);
    logInfo(`Backup: ${backupFile}`);
    logInfo(`Horário: ${date}`);
    return { uploadedFiles, deletedFiles, backupFile, date, commitIds, firstPush: plan.firstPush };
  } catch (error) {
    if (uploadedFiles.length > 0) {
      logError('Arquivos enviados antes da falha:');
      for (const filePath of uploadedFiles) logError(`  ${filePath}`);
    }
    if (deletedFiles.length > 0) {
      logError('Arquivos removidos antes da falha:');
      for (const filePath of deletedFiles) logError(`  ${filePath}`);
    }
    error.uploadedFiles = [...uploadedFiles];
    error.deletedFiles = [...deletedFiles];
    throw error;
  } finally {
    if (client) {
      await client.disconnect().catch((error) => logWarn(`Aviso ao desconectar: ${error.message}`));
    }
  }
}

const command = new Command('push')
  .alias('deploy')
  .description('Envia as alterações ao servidor remoto')
  .option('--dry-run', 'simula o deploy sem conectar ou alterar arquivos remotos')
  .action((commandOptions) => runPush({ dryRun: commandOptions.dryRun }));

module.exports = command;
module.exports.collectPendingChanges = collectPendingChanges;
module.exports.deployActor = deployActor;
module.exports.preflightLocalFiles = preflightLocalFiles;
module.exports.remoteFilePath = remoteFilePath;
module.exports.runPush = runPush;
module.exports.safeRelativePath = safeRelativePath;
