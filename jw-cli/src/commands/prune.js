const { Command } = require('commander');
const { logInfo, logSuccess, logWarn } = require('../lib/logger');
const { loadConfig } = require('../lib/project-config');
const { parseDuration, pruneBackups } = require('../lib/prune');
const { getRemoteClient } = require('../lib/remote');

async function runPrune(olderThan, options = {}) {
  const cwd = options.cwd || process.cwd();
  parseDuration(olderThan);
  const config = await loadConfig(cwd);
  const client = await (options.clientFactory || getRemoteClient)(config);
  try {
    const result = await (options.pruner || pruneBackups)(client, config, olderThan, options);
    if (options.dryRun) logWarn('DRY RUN: nenhum backup será removido.');
    if (result.candidates.length === 0) logInfo('Nenhum backup antigo encontrado.');
    for (const backup of result.candidates) logInfo(`  ${options.dryRun ? 'removeria' : 'removido'}: ${backup}`);
    if (!options.dryRun) logSuccess(`${result.deleted.length} backup(s) removido(s).`);
    return result;
  } finally {
    await client.disconnect();
  }
}

const command = new Command('prune')
  .description('Remove backups antigos somente quando solicitado')
  .requiredOption('--older-than <duração>', 'idade mínima, por exemplo 90d')
  .option('--dry-run', 'lista sem remover')
  .action((commandOptions) => runPrune(commandOptions.olderThan, { dryRun: commandOptions.dryRun }));

module.exports = command;
module.exports.runPrune = runPrune;
