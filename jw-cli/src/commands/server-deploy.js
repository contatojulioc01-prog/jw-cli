const { Command } = require('commander');
const { runCommit } = require('./commit');
const { runPush } = require('./push');
const { ensureInitialized } = require('../lib/project-state');

async function runServerDeploy(serverName, message, options = {}) {
  const cwd = options.cwd || process.cwd();
  await ensureInitialized(cwd);

  const commitMessage = typeof message === 'string' && message.trim()
    ? message.trim()
    : (options.message && typeof options.message === 'string' ? options.message.trim() : undefined);

  await runCommit(commitMessage, {
    cwd,
    progress: options.progress,
    uuid: options.uuid,
    now: options.now,
    serverConfig: options.serverConfig,
  });

  return await runPush({
    cwd,
    serverName,
    dryRun: options.dryRun,
    clientFactory: options.clientFactory,
    backupCreator: options.backupCreator,
    manifestAppender: options.manifestAppender,
    progress: options.progress,
    now: options.now,
    prompt: options.prompt,
    serverConfig: options.serverConfig,
  });
}

function createServerDeployCommand(serverName, description) {
  return new Command(serverName)
    .description(description || `Cria commit e executa deploy para ${serverName}`)
    .argument('[message]', 'mensagem opcional do commit')
    .option('-m, --message <message>', 'mensagem do commit')
    .option('--dry-run', 'simula o deploy sem conectar ou alterar arquivos remotos')
    .action((messageArg, commandOptions) => runServerDeploy(serverName, commandOptions.message || messageArg, {
      dryRun: commandOptions.dryRun,
    }));
}

const prodCommand = createServerDeployCommand('prod', 'Cria commit e executa deploy para produção');
const devCommand = createServerDeployCommand('dev', 'Cria commit e executa deploy para desenvolvimento');
const hmlCommand = createServerDeployCommand('hml', 'Cria commit e executa deploy para homologação');
const stagingCommand = createServerDeployCommand('staging', 'Cria commit e executa deploy para staging');

module.exports = {
  createServerDeployCommand,
  devCommand,
  hmlCommand,
  prodCommand,
  runServerDeploy,
  stagingCommand,
};
