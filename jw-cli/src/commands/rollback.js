const { Command } = require('commander');
const { logInfo, logSuccess } = require('../lib/logger');
const { configuredServerNames, loadConfig } = require('../lib/project-config');
const { ensureInitialized, loadState, saveState } = require('../lib/project-state');
const { getRemoteClient } = require('../lib/remote');
const { executeRollback } = require('../lib/rollback');

async function selectServer(cwd, options = {}) {
  const config = await loadConfig(cwd, { serverConfig: options.serverConfig });
  const serverNames = configuredServerNames(config);
  if (options.server) {
    const matched = serverNames.find((name) => name.toLowerCase() === String(options.server).toLowerCase());
    if (!matched) throw new Error(`O servidor ${options.server} não está configurado neste projeto.`);
    return matched;
  }
  if (serverNames.length === 1) return serverNames[0];
  if (serverNames.length > 1) {
    if (options.prompt) {
      const answers = await options.prompt([{
        type: 'list',
        name: 'server',
        message: 'Qual servidor deseja reverter (rollback)?',
        choices: serverNames,
      }]);
      return answers.server;
    }
    return serverNames[0];
  }
  return null;
}

async function runRollback(options = {}) {
  const cwd = options.cwd || process.cwd();
  await ensureInitialized(cwd);
  const serverName = await selectServer(cwd, options);
  const config = await loadConfig(cwd, {
    serverName,
    serverConfig: options.serverConfig,
  });
  const state = await loadState(cwd);
  const client = await (options.clientFactory || getRemoteClient)(config);

  try {
    const result = await (options.rollbackExecutor || executeRollback)(client, config, state, {
      ...options,
      serverName,
    });
    if (result.nextState && !options.dryRun) {
      await saveState(cwd, result.nextState);
    }
    if (!options.dryRun) {
      logSuccess('Rollback concluído com sucesso.');
    }
    return result;
  } finally {
    await client.disconnect();
  }
}

const command = new Command('rollback')
  .description('Reverte o último deploy no servidor alvo de forma rápida e segura')
  .option('-s, --server <nome>', 'nome do servidor para rollback')
  .option('--dry-run', 'simula a reversão sem alterar arquivos ou serviços')
  .action((commandOptions) => runRollback({
    server: commandOptions.server,
    dryRun: commandOptions.dryRun,
  }));

module.exports = command;
module.exports.runRollback = runRollback;

