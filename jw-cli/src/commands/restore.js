const { Command } = require('commander');
const { logInfo, logSuccess } = require('../lib/logger');
const { loadConfig } = require('../lib/project-config');
const { getRemoteClient } = require('../lib/remote');
const { restoreBackup } = require('../lib/restore');

async function runRestore(identifier, options = {}) {
  const cwd = options.cwd || process.cwd();
  const config = await loadConfig(cwd);
  const client = await (options.clientFactory || getRemoteClient)(config);
  try {
    const result = await (options.restorer || restoreBackup)(client, config, identifier, options);
    logSuccess('Restauração concluída com sucesso.');
    logInfo(`Backup restaurado: ${result.restoredBackup}`);
    logInfo(`Backup de segurança: ${result.safetyBackup}`);
    return result;
  } finally {
    await client.disconnect();
  }
}

const command = new Command('restore')
  .argument('<backup>', 'nome, caminho ou ID do deploy')
  .description('Restaura um backup por nome, caminho ou ID do deploy')
  .action((identifier) => runRestore(identifier));

module.exports = command;
module.exports.runRestore = runRestore;
