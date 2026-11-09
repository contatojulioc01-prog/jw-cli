const { Command } = require('commander');
const { logInfo, logSuccess, logWarn } = require('../lib/logger');
const { loadConfig } = require('../lib/project-config');
const { parseDuration, pruneBackups } = require('../lib/prune');
const { getRemoteClient } = require('../lib/remote');

async function runPrune(olderThan = '7d', options = {}) {
  const cwd = options.cwd || process.cwd();
  parseDuration(olderThan);
  const config = await loadConfig(cwd, { serverConfig: options.serverConfig });
  const client = await (options.clientFactory || getRemoteClient)(config);
  try {
    const keepAtLeast = options.keepAtLeast !== undefined ? Number(options.keepAtLeast) : 1;
    const result = await (options.pruner || pruneBackups)(client, config, olderThan, {
      ...options,
      keepAtLeast,
    });
    if (options.dryRun) logWarn('DRY RUN: nenhum backup será removido.');
    if (result.candidates.length === 0) {
      logInfo('Nenhum backup elegível para remoção (mantendo pelo menos 1 backup recente).');
    }
    for (const backup of result.candidates) logInfo(`  ${options.dryRun ? 'removeria' : 'removido'}: ${backup}`);
    if (!options.dryRun) {
      logSuccess(`${result.deleted.length} backup(s) removido(s). ${result.kept} backup(s) preservado(s).`);
    }
    return result;
  } finally {
    await client.disconnect();
  }
}

const command = new Command('prune')
  .description('Remove backups antigos respeitando o mínimo de 1 backup preservado')
  .option('--older-than <duração>', 'idade mínima (padrão: 7d)', '7d')
  .option('--keep-at-least <quantidade>', 'quantidade mínima de backups a preservar (padrão: 1)', '1')
  .option('--dry-run', 'lista sem remover')
  .action((commandOptions) => runPrune(commandOptions.olderThan, {
    dryRun: commandOptions.dryRun,
    keepAtLeast: commandOptions.keepAtLeast ? Number(commandOptions.keepAtLeast) : 1,
  }));

module.exports = command;
module.exports.runPrune = runPrune;
