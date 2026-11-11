const { Command } = require('commander');
const { resolveServerOrGlobal } = require('../lib/project-config');
const { getRemoteClient } = require('../lib/remote');
const { logError, logInfo, logSuccess, logWarn } = require('../lib/logger');
const { remoteDeployRoot } = require('./push');
const path = require('path');

async function readRemoteManifest(client, config) {
  const deployRoot = remoteDeployRoot(config);
  const manifestPath = path.posix.join(String(deployRoot).replace(/\\/g, '/'), 'deploy-manifest.json');

  if (typeof client.downloadBuffer === 'function') {
    try {
      const buffer = await client.downloadBuffer(manifestPath);
      if (buffer && buffer.length > 0) {
        return JSON.parse(buffer.toString('utf8'));
      }
    } catch (err) {
      // Arquivo inexistente ou ilegível
    }
  }
  return null;
}

async function runManifest(options = {}) {
  const cwd = options.cwd || process.cwd();
  const resolved = await resolveServerOrGlobal({
    cwd,
    serverName: options.serverName,
    serverConfig: options.serverConfig,
  });

  const clientFactory = options.clientFactory || getRemoteClient;
  const client = await clientFactory(resolved.config);

  try {
    logInfo(`Lendo manifesto remoto de deploy em "${resolved.serverName}"...`);
    const manifest = await readRemoteManifest(client, resolved.config);

    if (!manifest || !Array.isArray(manifest.deploys) || manifest.deploys.length === 0) {
      logInfo('Nenhum registro de deploy encontrado no manifesto remoto.');
      return;
    }

    const deploys = [...manifest.deploys].reverse();
    logSuccess(`\nÚltimos deploies registrados em "${resolved.serverName}":\n`);

    console.table(
      deploys.slice(0, options.limit || 20).map((d) => ({
        Data: d.date,
        Autor: d.deployedBy || 'N/A',
        Mensagens: Array.isArray(d.commitMessages) ? d.commitMessages.join(' | ') : (d.commitMessages || ''),
        Arquivos: `+${d.filesUploaded || 0} / -${d.filesDeleted || 0}`,
        Backup: d.backupFile || 'nenhum',
        Rollback: d.isRollback ? 'SIM' : 'NÃO',
      }))
    );
  } finally {
    if (client && typeof client.disconnect === 'function') {
      await client.disconnect().catch(() => {});
    }
  }
}

const manifestCommand = new Command('manifest')
  .description('Inspeciona o histórico e auditoria do deploy-manifest.json no servidor remoto')
  .option('--server <name>', 'nome do servidor configurado para auditoria')
  .option('--limit <number>', 'quantidade máxima de registros a exibir (padrão: 20)', '20')
  .addHelpText('after', `
Informações Exibidas:
  - Data e hora UTC/ISO da publicação
  - Autor responsável (usuário e máquina de origem)
  - Mensagens dos commits consolidados
  - Quantidade de arquivos transferidos e excluídos
  - Arquivo de backup (.tar.gz) correspondente
  - Indicação se o deploy foi decorrente de um rollback

Exemplos:
  $ jw manifest --server producao
  $ jw manifest --server hml --limit 50
`)
  .action((cmdOptions) =>
    runManifest({
      serverName: cmdOptions.server,
      limit: parseInt(cmdOptions.limit, 10) || 20,
    })
  );

module.exports = manifestCommand;
module.exports.readRemoteManifest = readRemoteManifest;
module.exports.runManifest = runManifest;

