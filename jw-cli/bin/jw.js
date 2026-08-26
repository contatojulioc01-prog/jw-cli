#!/usr/bin/env node

const { Command } = require('commander');
const chalk = require('chalk');
const packageJson = require('../package.json');
const commands = [
  require('../src/commands/init'),
  require('../src/commands/commit'),
  require('../src/commands/push'),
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

program.parseAsync(process.argv).catch((error) => {
  if (error.code === 'commander.helpDisplayed' || error.code === 'commander.version') return;
  const verbose = process.argv.includes('--verbose');
  const message = String(error.message || error).replace(/^error:\s*/i, '');
  console.error(chalk.red(verbose ? (error.stack || message) : `Erro: ${message}`));
  process.exitCode = 1;
});
