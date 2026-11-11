const { Command } = require('commander');
const { logInfo, logSuccess } = require('../lib/logger');
const { configuredServerNames, loadConfig } = require('../lib/project-config');
const { ensureInitialized, loadState, saveState } = require('../lib/project-state');
const { getRemoteClient } = require('../lib/remote');
const { executeRollback } = require('../lib/rollback');
const { loadPrompt } = require('../lib/prompt');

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
    const prompt = options.prompt || await loadPrompt();
    const answers = await prompt([{
      type: 'list',
      name: 'server',
      message: 'Qual servidor deseja reverter (rollback)?',
      choices: serverNames,
    }]);
    return answers.server;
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
  .description('Reverte o último deploy no servidor alvo de forma rápida e segura restaurando o backup imediatamente anterior')
  .option('-s, --server <nome>', 'nome do servidor configurado para executar a reversão')
  .option('--dry-run', 'simula a reversão sem alterar arquivos, backups ou processos remotos')
  .addHelpText('after', `
Como Funciona o Rollback:
  1. Identifica o último backup de segurança (.tar.gz) gerado antes da última publicação no servidor.
  2. Cria preventivamente um novo backup de segurança do estado atual antes da reversão.
  3. Descompacta e restaura os arquivos da versão anterior no deployPath remoto.
  4. Reinicia o processo PM2 associado para restabelecer a estabilidade do serviço.
  5. Atualiza o deploy-manifest.json e o estado local (.jwdata/state.json).

Exemplos:
  $ jw rollback
  $ jw rollback --server producao
  $ jw rollback --server hml --dry-run
`)
  .action((commandOptions) => runRollback({
    server: commandOptions.server,
    dryRun: commandOptions.dryRun,
  }));

module.exports = command;
module.exports.runRollback = runRollback;

