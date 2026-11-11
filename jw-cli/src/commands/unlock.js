const { Command } = require('commander');
const { resolveServerOrGlobal } = require('../lib/project-config');
const { getRemoteClient } = require('../lib/remote');
const { logError, logInfo, logSuccess, logWarn } = require('../lib/logger');
const { releaseDeployLock } = require('../lib/lock');
const { remoteDeployRoot } = require('./push');

async function runUnlock(options = {}) {
  const cwd = options.cwd || process.cwd();
  const resolved = await resolveServerOrGlobal({
    cwd,
    serverName: options.serverName,
    serverConfig: options.serverConfig,
  });

  const clientFactory = options.clientFactory || getRemoteClient;
  const client = await clientFactory(resolved.config);

  try {
    const deployRoot = remoteDeployRoot(resolved.config);
    logInfo(`Liberando deploy lock em "${resolved.serverName}"...`);
    await releaseDeployLock(client, deployRoot);
    logSuccess(`Bloqueio de deploy liberado com sucesso para "${resolved.serverName}".`);
  } finally {
    if (client && typeof client.disconnect === 'function') {
      await client.disconnect().catch(() => {});
    }
  }
}

const unlockCommand = new Command('unlock')
  .description('Remove forçadamente o arquivo de trava concorrente (.jwdeploy.lock) no servidor remoto')
  .option('--server <name>', 'nome do servidor para liberar o bloqueio')
  .addHelpText('after', `
Utilização:
  Utilize quando um deploy anterior foi interrompido abruptamente (ex.: queda de conexão ou energia)
  e o bloqueio não expirou automaticamente pelo lease TTL de 15 minutos.

Exemplo:
  $ jw unlock --server producao
`)
  .action((cmdOptions) => runUnlock({ serverName: cmdOptions.server }));

module.exports = unlockCommand;
module.exports.runUnlock = runUnlock;

