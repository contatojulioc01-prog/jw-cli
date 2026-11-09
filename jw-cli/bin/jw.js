#!/usr/bin/env node

const { Command } = require('commander');
const chalkModule = require('chalk');
const chalk = chalkModule.default || chalkModule;
const packageJson = require('../package.json');
const {
  prodCommand,
  devCommand,
  hmlCommand,
  stagingCommand,
  runServerDeploy,
} = require('../src/commands/server-deploy');

const commands = [
  require('../src/commands/init'),
  require('../src/commands/commit'),
  require('../src/commands/push'),
  require('../src/commands/rollback'),
  require('../src/commands/pm2'),
  require('../src/commands/manifest'),
  require('../src/commands/unlock'),
  prodCommand,
  devCommand,
  hmlCommand,
  stagingCommand,
  require('../src/commands/status'),
  require('../src/commands/diff'),
  require('../src/commands/restore'),
  require('../src/commands/prune'),
  require('../src/commands/log'),
  require('../src/commands/config'),
];

const program = new Command();

program
  .name('jw')
  .description('CLI de deploy via SSH/FTP')
  .version(packageJson.version)
  .option('--verbose', 'exibe o stack trace completo em caso de erro')
  .exitOverride()
  .configureOutput({ writeErr: () => {} });

for (const command of commands) {
  program.addCommand(command);
}

program
  .command('*', { hidden: true })
  .argument('[message]', 'mensagem opcional do commit')
  .option('-m, --message <message>', 'mensagem do commit')
  .option('--dry-run', 'simula o deploy sem conectar ou alterar arquivos remotos')
  .action(async (messageArg, commandOptions, commandObject) => {
    const rawArgs = commandObject.args || [];
    const serverName = rawArgs[0];
    const message = commandOptions.message || rawArgs.slice(1).join(' ') || messageArg;
    await runServerDeploy(serverName, message, {
      dryRun: commandOptions.dryRun,
    });
  });

program.parseAsync(process.argv).catch((error) => {
  if (error.code === 'commander.helpDisplayed' || error.code === 'commander.version') return;
  const verbose = process.argv.includes('--verbose');
  const message = String(error.message || error).replace(/^error:\s*/i, '');
  console.error(chalk.red(verbose ? (error.stack || message) : `Erro: ${message}`));
  process.exitCode = 1;
});
