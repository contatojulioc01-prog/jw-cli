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

const { showInteractiveMenu } = require('../src/commands/menu');

const commands = [
  require('../src/commands/init'),
  require('../src/commands/commit'),
  require('../src/commands/push'),
  require('../src/commands/rollback'),
  require('../src/commands/pm2'),
  require('../src/commands/port'),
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
  .description('JW Deploy CLI — Sistema de deploy incremental rápido e seguro via SSH/SFTP/FTP com PM2, backups e auditoria')
  .version(packageJson.version, '-v, --version', 'exibe a versão atual do JW Deploy')
  .helpOption('-h, --help', 'exibe esta ajuda com comandos e opções disponíveis')
  .option('--verbose', 'exibe detalhes e stack trace completo em caso de erro')
  .addHelpText('after', `
Guia Rápido dos Comandos:
  init                     Configura o projeto localmente (.jw) com servidores, PM2 e backups
  commit [-m msg] [-r]     Registra alterações dos arquivos. Se não houver deltas ou com -r, faz recommit completo
  push [--server s]        Envia commits pendentes ao servidor alvo com backup remoto e restart do PM2
  prod / dev / hml [msg]   Atalhos diretos: executa commit e push para o servidor indicado em um único comando
  rollback [--server s]    Reverte imediatamente para o backup imediatamente anterior restaurando estabilidade
  pm2 <status|logs|restart> Monitora consumo de CPU/Memória, exibe logs em tempo real e reinicia processos
  port [--start p] [--open p] Descobre portas livres no servidor remoto e libera portas no firewall (Linux/Windows)
  manifest [--server s]    Inspeciona o histórico e auditoria de deploys registrados em deploy-manifest.json
  unlock [--server s]      Remove bloqueio concorrente (.jwdeploy.lock) deixado por deploys interrompidos
  status / diff            Inspeciona arquivos locais alterados (A/M/D) antes de realizar o commit
  log                      Exibe o histórico local de commits e seus identificadores
  restore <backup>         Restaura um arquivo específico de backup no servidor
  prune [--older-than 7d]  Remove backups remotos antigos garantindo sempre a preservação de pelo menos 1 backup
  config                   Gerencia servidores globais, credenciais salvas e testa conexões

Exemplos Práticos:
  $ jw init                                  # Inicialização guiada no diretório atual
  $ jw commit -m "feat: novos endpoints"     # Grava alterações locais com mensagem
  $ jw commit                                # Grava sem mensagem (ou recommit se limpo)
  $ jw commit -r                             # Força recommit de todos os arquivos do deployPath
  $ jw push --server producao                # Envia commits pendentes para produção
  $ jw prod "correção urgente"               # Commit + Deploy imediato em produção
  $ jw dev                                   # Commit + Deploy imediato em desenvolvimento
  $ jw rollback --server producao            # Desfaz o último deploy no servidor
  $ jw port --server producao                # Descobre portas TCP disponíveis no servidor
  $ jw port --server producao --open 5000    # Abre a porta 5000 no firewall do servidor
  $ jw pm2 status --server producao          # Lista processos PM2 e consumo de recursos
  $ jw pm2 logs --server producao --lines 50 # Mostra as últimas 50 linhas de log da API
  $ jw manifest --server producao            # Exibe histórico de deploys e quem publicou
  $ jw unlock --server producao              # Remove bloqueio de deploy concorrente

Fluxo de Trabalho Recomendado:
  1. jw init (uma vez por projeto)
  2. jw commit -m "mensagem" (ou apenas jw commit / jw commit -r)
  3. jw push (ou atalhos: jw dev, jw hml, jw prod, jw staging)

Para ajuda detalhada de qualquer comando, execute:
  $ jw <comando> --help  (exemplo: jw push --help, jw port --help)
`)
  .exitOverride()
  .configureOutput({ writeErr: () => {} });

for (const command of commands) {
  program.addCommand(command);
}

// Se o usuário digitar somente "jw" sem argumentos nem opções, abre o painel interativo por teclado
program.action(async () => {
  await showInteractiveMenu({ version: packageJson.version });
});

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
