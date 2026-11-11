const fs = require('fs/promises');
const path = require('path');
const chalkModule = require('chalk');
const chalk = chalkModule.default || chalkModule;

const { runCommit } = require('./commit');
const { runPush } = require('./push');
const { runRollback } = require('./rollback');
const { runPm2Status, runPm2Logs, runPm2Restart } = require('./pm2');
const { runPortCommand } = require('./port');
const { runManifest } = require('./manifest');
const { runUnlock } = require('./unlock');
const { runStatus } = require('./status');
const { runDiff } = require('./diff');
const { runLog } = require('./log');
const { runInit } = require('./init');
const { loadStoredConfig, configuredServerNames, findProjectRoot } = require('../lib/project-config');
const { loadServerConfig } = require('../lib/server-config');
const { loadInquirer } = require('../lib/prompt');

function renderBanner(version) {
  const line = '═'.repeat(54);
  console.log(chalk.cyan(`╔${line}╗`));
  console.log(chalk.cyan(`║  `) + chalk.bold.white(`JW Deploy CLI`) + chalk.gray(` v${version || '0.1.1'}`) + ' '.repeat(34) + chalk.cyan(`║`));
  console.log(chalk.cyan(`║  `) + chalk.gray('Painel de Ações Rápidas via Teclado [↑/↓ e Enter]') + ' '.repeat(5) + chalk.cyan(`║`));
  console.log(chalk.cyan(`╚${line}╝`));
}

async function showInteractiveMenu(options = {}) {
  const cwd = options.cwd || process.cwd();
  const inquirer = options.inquirer || await loadInquirer();
  const version = options.version || '0.1.1';

  let hasProject = false;
  let servers = [];
  let projectRoot = await findProjectRoot(cwd);
  try {
    const config = await loadStoredConfig(projectRoot || cwd);
    servers = configuredServerNames(config);
    hasProject = true;
  } catch {
    hasProject = false;
  }

  // Se a pasta atual não tiver .jw, carrega os servidores cadastrados globalmente
  if (servers.length === 0) {
    try {
      const globalConfig = await loadServerConfig(options.serverConfig);
      servers = (globalConfig.servers || []).map((s) => s.name);
    } catch {
      servers = [];
    }
  }

  renderBanner(version);

  const choices = [
    new inquirer.Separator(chalk.bold.yellow('─── Publicação & Deploy ───')),
    {
      name: `${chalk.green('☁')}  ${chalk.bold('Deploy (jw push)')} - Enviar alterações ao servidor`,
      value: 'push',
    },
    {
      name: `${chalk.blue('✓')}  ${chalk.bold('Criar Commit (jw commit)')} - Registrar alterações locais`,
      value: 'commit',
    },
    {
      name: `${chalk.magenta('↺')}  ${chalk.bold('Recommit Completo (jw commit -r)')} - Regravar todos os arquivos`,
      value: 'recommit',
    },
    {
      name: `${chalk.red('⎌')}  ${chalk.bold('Rollback (jw rollback)')} - Reverter para o último backup`,
      value: 'rollback',
    },

    new inquirer.Separator(chalk.bold.yellow('─── Operação & Servidor ───')),
    {
      name: `${chalk.cyan('⚡')}  ${chalk.bold('Status PM2 (jw pm2 status)')} - CPU, memória e status dos processos`,
      value: 'pm2_status',
    },
    {
      name: `${chalk.cyan('📋')}  ${chalk.bold('Logs PM2 (jw pm2 logs)')} - Exibir logs recentes da aplicação`,
      value: 'pm2_logs',
    },
    {
      name: `${chalk.yellow('↻')}  ${chalk.bold('Reiniciar PM2 (jw pm2 restart)')} - Reiniciar processo remoto`,
      value: 'pm2_restart',
    },
    {
      name: `${chalk.green('⌗')}  ${chalk.bold('Portas & Firewall (jw port)')} - Portas livres e regras de firewall`,
      value: 'port',
    },
    {
      name: `${chalk.blue('📜')}  ${chalk.bold('Histórico Remoto (jw manifest)')} - Auditoria de deploys realizados`,
      value: 'manifest',
    },
    {
      name: `${chalk.red('🔓')}  ${chalk.bold('Destravar Servidor (jw unlock)')} - Liberar trava concorrente (.lock)`,
      value: 'unlock',
    },

    new inquirer.Separator(chalk.bold.yellow('─── Inspeção Local & Configuração ───')),
    {
      name: `${chalk.gray('🔍')}  ${chalk.bold('Ver Alterações (jw status / diff)')} - Inspecionar arquivos modificados`,
      value: 'status',
    },
    {
      name: `${chalk.gray('⏳')}  ${chalk.bold('Histórico Local (jw log)')} - Lista cronológica de commits`,
      value: 'log',
    },
    {
      name: `${chalk.white('⚙')}  ${chalk.bold('Inicializar Projeto (jw init)')} - Configurar novo projeto JW`,
      value: 'init',
    },
    new inquirer.Separator(),
    {
      name: `${chalk.red('✖')}  ${chalk.gray('Sair')}`,
      value: 'exit',
    },
  ];

  const { action } = await inquirer.prompt([
    {
      type: 'list',
      name: 'action',
      message: 'Selecione a ação desejada:',
      pageSize: 16,
      choices,
    },
  ]);

  if (action === 'exit') {
    console.log(chalk.gray('Até logo!'));
    return;
  }

  const targetCwd = projectRoot || cwd;

  // Validação amigável para ações que dependem de um projeto JW local inicializado
  const projectOnlyActions = ['commit', 'recommit', 'push', 'rollback', 'status', 'log'];
  if (projectOnlyActions.includes(action) && !hasProject) {
    console.log(chalk.red('Esta pasta não é um projeto JW inicializado.'));
    console.log(chalk.gray('Execute ') + chalk.bold('jw init') + chalk.gray(' para inicializar um novo projeto nesta pasta.'));
    return;
  }

  // Se a ação depender de servidores e não houver nenhum cadastrado (nem local nem global)
  const serverActions = ['push', 'rollback', 'pm2_status', 'pm2_logs', 'pm2_restart', 'port', 'manifest', 'unlock'];
  if (serverActions.includes(action) && servers.length === 0) {
    console.log(chalk.red('Nenhum servidor cadastrado.'));
    console.log(chalk.gray('Execute ') + chalk.bold('jw config') + chalk.gray(' para cadastrar um servidor (SSH/FTP).'));
    return;
  }

  // Subfluxos interativos intuitivos
  if (action === 'commit') {
    const { msg } = await inquirer.prompt([
      {
        type: 'input',
        name: 'msg',
        message: 'Mensagem do commit (pressione Enter para padrão):',
        default: '',
      },
    ]);
    await runCommit(msg, { cwd: targetCwd });
    return;
  }

  if (action === 'recommit') {
    const { msg } = await inquirer.prompt([
      {
        type: 'input',
        name: 'msg',
        message: 'Mensagem para o recommit:',
        default: 'Recommit geral de arquivos',
      },
    ]);
    await runCommit(msg, { cwd: targetCwd, recommit: true });
    return;
  }

  if (action === 'push') {
    let targetServer = undefined;
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Para qual servidor deseja enviar?',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    const { dryRun } = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'dryRun',
        message: 'Deseja simular antes (dry-run)?',
        default: false,
      },
    ]);
    await runPush({ cwd: targetCwd, serverName: targetServer, dryRun });
    return;
  }

  if (action === 'rollback') {
    let targetServer = undefined;
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Qual servidor deseja reverter?',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    await runRollback({ cwd: targetCwd, server: targetServer });
    return;
  }

  if (action === 'pm2_status') {
    let targetServer = servers[0];
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Servidor:',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    await runPm2Status({ cwd: targetCwd, serverName: targetServer });
    return;
  }

  if (action === 'pm2_logs') {
    let targetServer = servers[0];
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Servidor:',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    const { lines } = await inquirer.prompt([
      {
        type: 'input',
        name: 'lines',
        message: 'Quantidade de linhas:',
        default: '50',
      },
    ]);
    await runPm2Logs({ cwd: targetCwd, serverName: targetServer, lines: parseInt(lines, 10) || 50 });
    return;
  }

  if (action === 'pm2_restart') {
    let targetServer = servers[0];
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Servidor:',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    await runPm2Restart({ cwd: targetCwd, serverName: targetServer });
    return;
  }

  if (action === 'port') {
    let targetServer = servers[0];
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Servidor:',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    const { mode } = await inquirer.prompt([
      {
        type: 'list',
        name: 'mode',
        message: 'Operação de porta:',
        choices: [
          { name: 'Descobrir portas livres', value: 'check' },
          { name: 'Abrir porta no firewall', value: 'open' },
        ],
      },
    ]);
    if (mode === 'open') {
      const { port } = await inquirer.prompt([
        {
          type: 'input',
          name: 'port',
          message: 'Informe o número da porta a liberar (1 a 65535):',
          validate: (val) => {
            const num = parseInt(val, 10);
            return (Number.isInteger(num) && num >= 1 && num <= 65535) ? true : 'Porta inválida.';
          },
        },
      ]);
      await runPortCommand({ cwd: targetCwd, serverName: targetServer, open: port });
    } else {
      await runPortCommand({ cwd: targetCwd, serverName: targetServer });
    }
    return;
  }

  if (action === 'manifest') {
    let targetServer = servers[0];
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Servidor:',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    await runManifest({ cwd: targetCwd, serverName: targetServer });
    return;
  }

  if (action === 'unlock') {
    let targetServer = servers[0];
    if (servers.length > 1) {
      const resp = await inquirer.prompt([
        {
          type: 'list',
          name: 'server',
          message: 'Servidor:',
          choices: servers,
        },
      ]);
      targetServer = resp.server;
    }
    await runUnlock({ cwd: targetCwd, serverName: targetServer });
    return;
  }

  if (action === 'status') {
    await runStatus({ cwd: targetCwd });
    return;
  }

  if (action === 'log') {
    await runLog({ cwd: targetCwd });
    return;
  }

  if (action === 'init') {
    await runInit({ cwd });
    return;
  }
}

module.exports = {
  renderBanner,
  showInteractiveMenu,
};

