const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const { promisify } = require('util');
const { randomUUID } = require('crypto');
const { Command } = require('commander');
const {
  createPm2Process, normalizePm2StartArguments, readPm2Processes, selectPm2Process,
} = require('./init');
const { createBackup, formatTimestamp, joinRemote, shellQuote } = require('../lib/backup');
const { getDeployPaths, projectSnapshot } = require('../lib/deploy-paths');
const { computeDiff } = require('../lib/diff');
const { logError, logInfo, logSuccess, logWarn } = require('../lib/logger');
const { appendDeploy } = require('../lib/manifest');
const { pruneBackups } = require('../lib/prune');
const { acquireDeployLock, releaseDeployLock } = require('../lib/lock');
const { performHealthCheck } = require('../lib/health-check');
const { runRollback } = require('./rollback');
const {
  configuredServerNames, loadConfig, loadStoredConfig, saveConfig,
} = require('../lib/project-config');
const { loadState, saveState } = require('../lib/project-state');
const { ProgressBar } = require('../lib/progress-bar');
const { getRemoteClient } = require('../lib/remote');

const execAsync = promisify(exec);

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

function remoteDeployRoot(config) {
  const remoteRoot = config.remote.remotePath;
  if (!config.deployFolder) return remoteRoot;
  const folder = String(config.deployFolder).trim();
  if (!folder || folder === '.' || folder === '..' || /[\\/:*?"<>|]/.test(folder)) {
    throw new Error(`nome de pasta remota inválido: ${config.deployFolder}`);
  }
  return remoteFilePath(remoteRoot, folder);
}

function pm2Process(config) {
  if (!config.pm2 || config.pm2.process === undefined || config.pm2.process === null) return null;
  const processCode = String(config.pm2.process).trim();
  if (!/^[A-Za-z0-9._:-]+$/.test(processCode)) {
    throw new Error('ID ou nome do processo PM2 inválido no arquivo .jw.');
  }
  if (config.remote.protocol !== 'ssh') {
    throw new Error('O controle do PM2 requer conexão SSH.');
  }
  return processCode;
}

function pendingPm2StartArguments(config) {
  if (!config.pm2 || config.pm2.process !== undefined) return null;
  const startArguments = String(config.pm2.startArguments || '').trim();
  if (!startArguments || /[\r\n]/.test(startArguments)) {
    throw new Error('Argumentos pendentes do PM2 inválidos no arquivo .jw.');
  }
  if (config.remote.protocol !== 'ssh') {
    throw new Error('A criação do PM2 requer conexão SSH.');
  }
  return normalizePm2StartArguments(startArguments, config.remote.os);
}

function saveSelectedPm2(config, pm2) {
  config.pm2 = pm2;
  if (config.server && configuredServerNames(config).length > 0) {
    config.pm2ByServer = {
      ...(config.pm2ByServer || {}),
      [config.server]: pm2,
    };
  }
}

async function runPm2Command(client, action, processCode) {
  const result = await client.execCommand(`pm2 ${action} ${processCode}`);
  if (!result || result.code !== 0) {
    const details = result && String(result.stderr || result.stdout || '').trim();
    throw new Error(`Falha ao executar pm2 ${action} ${processCode}${details ? `: ${details}` : '.'}`);
  }
}

function postDeployCommands(config) {
  if (config.postDeployCommands === undefined) return [];
  if (!Array.isArray(config.postDeployCommands)) {
    throw new Error('postDeployCommands deve ser uma lista de comandos no arquivo .jw.');
  }
  const commands = config.postDeployCommands.map((command) => String(command).trim());
  if (commands.some((command) => !command)) {
    throw new Error('postDeployCommands não pode conter comandos vazios.');
  }
  if (commands.length > 0 && config.remote.protocol !== 'ssh') {
    throw new Error('Comandos pós-deploy requerem conexão SSH.');
  }
  return commands;
}

function preDeployCommands(config) {
  if (config.preDeployCommands === undefined) return [];
  if (!Array.isArray(config.preDeployCommands)) {
    throw new Error('preDeployCommands deve ser uma lista de comandos no arquivo .jw.');
  }
  const commands = config.preDeployCommands.map((command) => String(command).trim());
  if (commands.some((command) => !command)) {
    throw new Error('preDeployCommands não pode conter comandos vazios.');
  }
  return commands;
}

async function runPreDeployCommands(cwd, commands, options = {}) {
  const runner = options.preDeployRunner || (async (cmd, dir) => execAsync(cmd, { cwd: dir, maxBuffer: 10 * 1024 * 1024 }));
  for (const command of commands) {
    logInfo(`Executando comando pré-deploy local: ${command}`);
    try {
      const result = await runner(command, cwd);
      const stdout = result && result.stdout ? String(result.stdout).trim() : '';
      if (stdout) logInfo(stdout);
    } catch (error) {
      const details = String(error.stderr || error.stdout || error.message || '').trim();
      throw new Error(`Falha no comando pré-deploy "${command}"${details ? `: ${details}` : '.'}`);
    }
  }
}

function buildPostDeployCommand(config, deployRoot, command) {
  if (config.remote.os === 'windows') {
    const winPath = String(deployRoot).replace(/\//g, '\\');
    return `cd /d "${winPath}" && ${command}`;
  }
  return `cd ${shellQuote(deployRoot)} && ${command}`;
}

async function runPostDeployCommands(client, config, deployRoot, commands) {
  for (const command of commands) {
    logInfo(`Executando comando pós-deploy: ${command}`);
    const result = await client.execCommand(buildPostDeployCommand(config, deployRoot, command));
    if (!result || result.code !== 0) {
      const details = result && String(result.stderr || result.stdout || '').trim();
      throw new Error(`Falha no comando pós-deploy "${command}"${details ? `: ${details}` : '.'}`);
    }
  }
}

async function loadPrompt() {
  const inquirerModule = await import('inquirer');
  return inquirerModule.default.prompt.bind(inquirerModule.default);
}

function commitWasPushedTo(commit, serverName) {
  if (!serverName) return commit.pushed === true;
  if (Array.isArray(commit.pushedTo)) {
    return commit.pushedTo.some((name) => name.toLowerCase() === String(serverName).toLowerCase());
  }
  return commit.pushed === true;
}

function collectPendingChanges(state, deployPaths = ['.'], serverName) {
  const pendingCommits = state.commits.filter((commit) => !commitWasPushedTo(commit, serverName));
  if (pendingCommits.length === 0) return { pendingCommits, uploadFiles: [], deleteFiles: [], backupRemotePaths: [], firstPush: false };

  const serverLastPush = serverName && state.lastPushes && state.lastPushes[serverName];
  const firstPush = !(serverName ? serverLastPush : state.lastPush)
    && !state.commits.some((commit) => commitWasPushedTo(commit, serverName));
  const lastPushedCommit = [...state.commits].reverse()
    .find((commit) => commitWasPushedTo(commit, serverName));
  const latestPendingCommit = pendingCommits[pendingCommits.length - 1];
  const previous = projectSnapshot(firstPush ? {} : lastPushedCommit && lastPushedCommit.snapshot || {}, deployPaths);
  const current = projectSnapshot(latestPendingCommit.snapshot || {}, deployPaths);
  const diff = computeDiff(previous.hashes, current.hashes);
  const uploadRemotePaths = [...diff.added, ...diff.modified].sort();
  const deleteRemotePaths = diff.deleted.sort();
  const uploadFiles = uploadRemotePaths.map((remotePath) => safeRelativePath(current.sources[remotePath]));
  const deleteFiles = deleteRemotePaths.map((remotePath) => safeRelativePath(previous.sources[remotePath]));
  const backupRemotePaths = Object.keys(previous.hashes).sort();
  return {
    pendingCommits,
    uploadFiles,
    deleteFiles,
    uploadTargets: Object.fromEntries(uploadRemotePaths.map((remotePath) => [current.sources[remotePath], remotePath])),
    deleteTargets: Object.fromEntries(deleteRemotePaths.map((remotePath) => [previous.sources[remotePath], remotePath])),
    backupRemotePaths,
    firstPush,
  };
}

async function selectPushServer(cwd, options = {}) {
  const stored = await loadStoredConfig(cwd);
  const serverNames = configuredServerNames(stored);
  if (serverNames.length === 0) return undefined;
  if (options.serverName) {
    const query = String(options.serverName).trim();
    const queryLower = query.toLowerCase();
    const normalizedQuery = queryLower.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    // 1. Exact match (case-insensitive)
    let selected = serverNames.find((name) => name.toLowerCase() === queryLower);

    // 2. Exact match ignoring accents (e.g. producao === produção)
    if (!selected) {
      selected = serverNames.find((name) => {
        const normName = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return normName === normalizedQuery;
      });
    }

    // 3. Alias / prefix matching (e.g. prod -> produção/producao/production, dev -> desenvolvimento/development, hml -> homologação/homolog)
    if (!selected) {
      selected = serverNames.find((name) => {
        const normName = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (normName.startsWith(normalizedQuery)) return true;
        if (normalizedQuery === 'prod' && normName.startsWith('produc')) return true;
        if (normalizedQuery === 'dev' && normName.startsWith('desenv')) return true;
        if (normalizedQuery === 'hml' && normName.startsWith('homolog')) return true;
        if ((normalizedQuery === 'stg' || normalizedQuery === 'staging') && normName.startsWith('stag')) return true;
        return false;
      });
    }

    // 4. Substring match if unique
    if (!selected) {
      const matches = serverNames.filter((name) => {
        const normName = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return normName.includes(normalizedQuery);
      });
      if (matches.length === 1) {
        selected = matches[0];
      }
    }

    if (!selected) {
      throw new Error(`O servidor ${options.serverName} não está selecionado neste projeto.`);
    }
    return selected;
  }
  const prompt = options.prompt || await loadPrompt();
  const answer = await prompt([{
    type: 'list',
    name: 'deployServer',
    message: 'Para qual servidor deseja fazer o deploy?',
    choices: serverNames,
  }]);
  return answer.deployServer;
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
  if (!backupFile) return null;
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
  const serverName = await selectPushServer(cwd, options);
  const config = await loadConfig(cwd, {
    serverName,
    serverConfig: options.serverConfig,
  });
  const state = await loadState(cwd);
  const plan = collectPendingChanges(state, getDeployPaths(config), serverName);
  const deployRoot = remoteDeployRoot(config);
  let processCode = pm2Process(config);
  const pendingStartArguments = pendingPm2StartArguments(config);
  const shouldCreatePm2 = processCode === null && pendingStartArguments !== null;
  const shouldConfigurePm2 = config.remote.protocol === 'ssh'
    && processCode === null && !shouldCreatePm2;
  const commands = postDeployCommands(config);
  const preCommands = preDeployCommands(config);
  const backupEnabled = !config.backup || config.backup.enabled !== false;

  if (plan.pendingCommits.length === 0) {
    logWarn('nada para enviar, rode jw commit primeiro');
    return null;
  }

  if (options.dryRun) {
    const dateValue = options.now ? options.now() : new Date();
    const dateObject = dateValue instanceof Date ? dateValue : new Date(dateValue);
    const backupFile = backupEnabled ? joinRemote(
      config.remote.remotePath,
      config.backup.folder,
      `backup_${formatTimestamp(dateObject)}.tar.gz`,
    ) : null;
    logWarn('DRY RUN: nenhuma conexão será realizada e nenhum arquivo será alterado.');
    if (serverName) logInfo(`Servidor: ${serverName}`);
    logInfo(`Tipo de envio: ${plan.firstPush ? 'primeiro push completo' : 'push incremental'}`);
    for (const command of preCommands) logInfo(`Comando pré-deploy local: ${command}`);
    logInfo(backupEnabled ? `Backup simulado: ${backupFile}` : 'Backup: desativado para este projeto.');
    if (processCode) logInfo(`PM2: executaria pm2 stop ${processCode} antes e pm2 restart ${processCode} depois do deploy.`);
    if (shouldCreatePm2) logInfo('PM2: criará o processo configurado no init após concluir o deploy.');
    if (shouldConfigurePm2) logInfo('PM2: após o deploy, solicitará a seleção ou criação do processo.');
    for (const command of commands) logInfo(`Comando pós-deploy: ${command} (em ${deployRoot})`);
    logInfo(`Arquivos que seriam enviados (${plan.uploadFiles.length}):`);
    for (const filePath of plan.uploadFiles) {
      logInfo(`  + ${filePath} -> ${remoteFilePath(deployRoot, plan.uploadTargets[filePath])}`);
    }
    logInfo(`Arquivos que seriam removidos (${plan.deleteFiles.length}):`);
    for (const filePath of plan.deleteFiles) {
      logInfo(`  - ${remoteFilePath(deployRoot, plan.deleteTargets[filePath])}`);
    }
    return {
      dryRun: true,
      uploadedFiles: plan.uploadFiles,
      deletedFiles: plan.deleteFiles,
      backupFile,
      commitIds: plan.pendingCommits.map((commit) => commit.id),
      firstPush: plan.firstPush,
      server: serverName,
    };
  }

  if (preCommands.length > 0) {
    await runPreDeployCommands(cwd, preCommands, options);
  }
  await preflightLocalFiles(cwd, plan.uploadFiles);

  let client;
  let backupFile;
  let pm2Stopped = false;
  let pm2CreatedDuringPush = false;
  let lockAcquired = false;
  const uploadedFiles = [];
  const deletedFiles = [];
  const progress = options.progress || new ProgressBar('Push');
  try {
    logInfo(`Conectando ao servidor...`);
    client = await clientFactory(config);

    if (processCode) {
      logInfo(`Parando processo PM2: ${processCode}`);
      await runPm2Command(client, 'stop', processCode);
      pm2Stopped = true;
    }

    if (config.deployLock && config.deployLock.enabled === true) {
      await acquireDeployLock(client, config, deployRoot, {
        force: options.forceLock,
        now: options.now,
      });
      lockAcquired = true;
    }
    if (backupEnabled) {
      logInfo('Criando backup de segurança no servidor...');
      backupFile = await backupCreator(client, config, {
        sourceRoot: deployRoot,
        fileList: plan.backupRemotePaths,
      });

      if (typeof client.list === 'function') {
        try {
          const pruneFn = options.pruner || pruneBackups;
          const pruneResult = await pruneFn(client, config, '7d', { keepAtLeast: 1, now: options.now });
          if (pruneResult && pruneResult.deleted && pruneResult.deleted.length > 0) {
            logInfo(`Limpeza automática: ${pruneResult.deleted.length} backup(s) com mais de 7 dias removido(s).`);
          }
        } catch (pruneError) {
          logWarn(`Aviso: falha na limpeza automática de backups: ${pruneError.message}`);
        }
      }
    } else {
      logInfo('Backup desativado para este projeto; seguindo com o deploy.');
    }

    const totalFiles = plan.uploadFiles.length + plan.deleteFiles.length;
    logInfo('Iniciando transferência de arquivos...');
    progress.start(totalFiles);

    for (const filePath of plan.uploadFiles) {
      const localPath = path.resolve(cwd, ...filePath.split('/'));
      await client.uploadFile(localPath, remoteFilePath(deployRoot, plan.uploadTargets[filePath]));
      uploadedFiles.push(filePath);
      progress.update(uploadedFiles.length + deletedFiles.length);
    }
    for (const filePath of plan.deleteFiles) {
      await client.deleteFile(remoteFilePath(deployRoot, plan.deleteTargets[filePath]));
      deletedFiles.push(filePath);
      progress.update(uploadedFiles.length + deletedFiles.length);
    }
    progress.finish();

    if (commands.length > 0) logInfo('Executando comandos pós-deploy...');
    await runPostDeployCommands(client, config, deployRoot, commands);

    if (shouldCreatePm2) {
      logSuccess('Deploy dos arquivos concluído. Criando o processo PM2 configurado no init.');
      const previousProcesses = await readPm2Processes(client);
      const prompt = options.prompt || await loadPrompt();
      processCode = await createPm2Process(
        client, prompt, previousProcesses, pendingStartArguments, {
          commandBuilder: (command) => buildPostDeployCommand(config, deployRoot, command),
        },
      );
      pm2CreatedDuringPush = true;
      saveSelectedPm2(config, { process: processCode });
      await saveConfig(cwd, config);
      logSuccess(`Processo PM2 criado e salvo no projeto: ${processCode}`);
    } else if (shouldConfigurePm2) {
      logSuccess('Deploy dos arquivos concluído. Agora configure o processo PM2.');
      const prompt = options.prompt || await loadPrompt();
      const selection = await selectPm2Process(client, prompt, {
        writeOutput: options.writeOutput,
        withMetadata: true,
        remoteOs: config.remote.os,
        commandBuilder: (command) => buildPostDeployCommand(config, deployRoot, command),
      });
      processCode = selection.name;
      pm2CreatedDuringPush = selection.created;
      saveSelectedPm2(config, { process: processCode });
      await saveConfig(cwd, config);
      logSuccess(`Processo PM2 salvo no projeto: ${processCode}`);
    }

    const dateValue = options.now ? options.now() : new Date();
    const date = dateValue instanceof Date ? dateValue.toISOString() : new Date(dateValue).toISOString();
    const commitIds = plan.pendingCommits.map((commit) => commit.id);
    
    logInfo('Atualizando manifesto remoto e estado local...');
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
    const selectedServers = configuredServerNames(config);
    const nextState = {
      ...state,
      commits: state.commits.map((commit) => {
        if (!pendingIds.has(commit.id)) return commit;
        if (!serverName) return { ...commit, pushed: true };
        const pushedTo = [...new Set([...(commit.pushedTo || []), serverName])];
        const pushed = selectedServers.every((name) => pushedTo.some(
          (target) => target.toLowerCase() === name.toLowerCase(),
        ));
        return { ...commit, pushedTo, pushed };
      }),
      lastPush: { date, backupFile, commitIds },
      ...(serverName ? {
        lastPushes: {
          ...(state.lastPushes || {}),
          [serverName]: { date, backupFile, commitIds },
        },
      } : {}),
    };
    await saveState(cwd, nextState);

    if (processCode && !pm2CreatedDuringPush) {
      logInfo(`Iniciando processo PM2: ${processCode}`);
      await runPm2Command(client, 'restart', processCode);
      pm2Stopped = false;
    }

    // Health Check pós-deploy
    try {
      await performHealthCheck(client, config, {
        requestRunner: options.healthCheckRunner,
        sleepMs: options.healthCheckSleepMs,
      });
    } catch (healthError) {
      logError(`Falha na verificação de integridade pós-deploy: ${healthError.message}`);
      if (healthError.autoRollback && backupFile) {
        logWarn('Disparando auto-rollback imediato para restaurar versão estável...');
        try {
          await runRollback({
            cwd,
            serverName,
            clientFactory: () => client,
          });
          logWarn('Rollback de contingência concluído.');
        } catch (rollbackErr) {
          logError(`Falha durante o auto-rollback: ${rollbackErr.message}`);
        }
      }
      throw healthError;
    }

    logSuccess('Deploy concluído com sucesso.');
    logInfo(`Arquivos enviados: ${uploadedFiles.length}`);
    logInfo(`Arquivos deletados: ${deletedFiles.length}`);
    logInfo(backupFile ? `Backup: ${backupFile}` : 'Backup: não criado (desativado).');
    logInfo(`Horário: ${date}`);
    return {
      uploadedFiles, deletedFiles, backupFile, date, commitIds,
      firstPush: plan.firstPush, server: serverName,
    };
  } catch (error) {
    progress.stop();
    if (client && pm2Stopped) {
      try {
        logWarn(`O deploy falhou; tentando iniciar novamente o processo PM2: ${processCode}`);
        await runPm2Command(client, 'restart', processCode);
        pm2Stopped = false;
      } catch (restartError) {
        error.message = `${error.message} Também não foi possível reiniciar o PM2: ${restartError.message}`;
      }
    }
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
    if (client && lockAcquired) {
      await releaseDeployLock(client, deployRoot).catch(() => {});
    }
    if (client) {
      await client.disconnect().catch((error) => logWarn(`Aviso ao desconectar: ${error.message}`));
    }
  }
}

const command = new Command('push')
  .alias('deploy')
  .description('Envia as alterações e commits pendentes ao servidor remoto com backup e reinício do PM2')
  .option('--server <name>', 'nome ou apelido do servidor de destino configurado')
  .option('--dry-run', 'simula o envio sem conectar nem alterar arquivos remotos')
  .option('--force-lock', 'ignora e substitui bloqueio de deploy concorrente ativo no servidor')
  .addHelpText('after', `
Etapas do Deploy:
  1. Execução de preDeployCommands locais (se configurado no .jw)
  2. Aquisição de trava de deploy exclusiva (.jwdeploy.lock)
  3. Criação de backup de segurança remoto (.tar.gz) com retenção automática de 7 dias
  4. Envio delta dos arquivos modificados/adicionados e exclusão de órfãos
  5. Execução de comandos pós-deploy remotos via SSH
  6. Reinicialização do processo PM2 configurado
  7. Validação automática de integridade pós-deploy (Health Check)
  8. Atualização do histórico remoto (deploy-manifest.json) e liberação da trava

Exemplos:
  $ jw push
  $ jw push --server producao
  $ jw push --server dev --dry-run
  $ jw push --server producao --force-lock
`)
  .action((commandOptions) => runPush({
    dryRun: commandOptions.dryRun,
    serverName: commandOptions.server,
    forceLock: commandOptions.forceLock,
  }));

module.exports = command;
module.exports.collectPendingChanges = collectPendingChanges;
module.exports.commitWasPushedTo = commitWasPushedTo;
module.exports.deployActor = deployActor;
module.exports.preflightLocalFiles = preflightLocalFiles;
module.exports.pm2Process = pm2Process;
module.exports.pendingPm2StartArguments = pendingPm2StartArguments;
module.exports.postDeployCommands = postDeployCommands;
module.exports.buildPostDeployCommand = buildPostDeployCommand;
module.exports.remoteDeployRoot = remoteDeployRoot;
module.exports.remoteFilePath = remoteFilePath;
module.exports.runPm2Command = runPm2Command;
module.exports.runPostDeployCommands = runPostDeployCommands;
module.exports.runPush = runPush;
module.exports.saveSelectedPm2 = saveSelectedPm2;
module.exports.selectPushServer = selectPushServer;
module.exports.safeRelativePath = safeRelativePath;
