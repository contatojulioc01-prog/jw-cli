const { Command } = require('commander');
const { resolveServerOrGlobal } = require('../lib/project-config');
const { getRemoteClient } = require('../lib/remote');
const { logError, logInfo, logSuccess, logWarn } = require('../lib/logger');

function parsePm2Processes(rawOutput) {
  try {
    const list = JSON.parse(rawOutput);
    if (Array.isArray(list)) {
      return list.map((item) => ({
        id: item.pm_id,
        name: item.name,
        status: item.pm2_env ? item.pm2_env.status : 'desconhecido',
        cpu: item.monit ? item.monit.cpu : 0,
        memory: item.monit ? item.monit.memory : 0,
        restarts: item.pm2_env ? item.pm2_env.restart_time : 0,
        uptime: item.pm2_env ? item.pm2_env.pm_uptime : 0,
      }));
    }
  } catch (e) {
    // Caso não seja JSON, parser de fallback ou raw
  }
  return null;
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

async function runPm2Status(options = {}) {
  const cwd = options.cwd || process.cwd();
  const resolved = await resolveServerOrGlobal({
    cwd,
    serverName: options.serverName,
    serverConfig: options.serverConfig,
  });

  if (resolved.config.remote.protocol !== 'ssh') {
    throw new Error('Gerenciamento do PM2 remoto requer conexão SSH.');
  }

  const clientFactory = options.clientFactory || getRemoteClient;
  const client = await clientFactory(resolved.config);

  try {
    const result = await client.execCommand('pm2 jlist');
    if (!result || result.code !== 0) {
      if (options.json) {
        const errMsg = (result && (result.stderr || result.stdout)) || 'PM2 não encontrado ou erro ao executar pm2 jlist.';
        throw new Error(String(errMsg).trim());
      }
      // Fallback para pm2 status tabular
      const rawResult = await client.execCommand('pm2 status');
      logInfo(rawResult ? rawResult.stdout : 'Nenhum processo retornado.');
      return;
    }

    const list = parsePm2Processes(result.stdout) || [];
    if (options.json) {
      const payload = {
        server: resolved.serverName,
        os: (resolved.config.remote && resolved.config.remote.os) || 'linux',
        processes: list.map((p) => ({
          ...p,
          memoryFormatted: formatBytes(p.memory),
        })),
      };
      console.log(JSON.stringify(payload));
      return payload;
    }

    if (list.length === 0) {
      logInfo('Nenhum processo PM2 em execução no servidor.');
      return;
    }

    logInfo(`\nProcessos PM2 em "${resolved.serverName}":`);
    console.table(
      list.map((p) => ({
        ID: p.id,
        Nome: p.name,
        Status: p.status,
        CPU: `${p.cpu}%`,
        Memória: formatBytes(p.memory),
        Reinicializações: p.restarts,
      }))
    );
  } finally {
    if (client && typeof client.disconnect === 'function') {
      await client.disconnect().catch(() => {});
    }
  }
}

async function runPm2Logs(options = {}) {
  const cwd = options.cwd || process.cwd();
  const resolved = await resolveServerOrGlobal({
    cwd,
    serverName: options.serverName,
    serverConfig: options.serverConfig,
  });

  if (resolved.config.remote.protocol !== 'ssh') {
    throw new Error('Visualização de logs do PM2 requer conexão SSH.');
  }

  const lines = options.lines || 50;
  const processName = options.process || (resolved.config.pm2 && resolved.config.pm2.process) || '';
  const command = `pm2 logs ${processName} --lines ${lines} --nostream`;

  const clientFactory = options.clientFactory || getRemoteClient;
  const client = await clientFactory(resolved.config);

  try {
    logInfo(`Buscando últimas ${lines} linhas de log ${processName ? `do processo "${processName}"` : ''}...`);
    const result = await client.execCommand(command);
    if (result && result.stdout) {
      console.log(result.stdout);
    }
    if (result && result.stderr) {
      console.error(result.stderr);
    }
  } finally {
    if (client && typeof client.disconnect === 'function') {
      await client.disconnect().catch(() => {});
    }
  }
}

async function runPm2Restart(options = {}) {
  const cwd = options.cwd || process.cwd();
  const resolved = await resolveServerOrGlobal({
    cwd,
    serverName: options.serverName,
    serverConfig: options.serverConfig,
  });

  if (resolved.config.remote.protocol !== 'ssh') {
    throw new Error('Reinicialização de processo PM2 requer conexão SSH.');
  }

  const processName = options.process || (resolved.config.pm2 && resolved.config.pm2.process);
  if (!processName) {
    throw new Error('Nenhum processo PM2 foi especificado ou configurado para este servidor.');
  }

  const clientFactory = options.clientFactory || getRemoteClient;
  const client = await clientFactory(resolved.config);

  try {
    logInfo(`Reiniciando processo PM2 "${processName}" em "${resolved.serverName}"...`);
    const result = await client.execCommand(`pm2 restart ${processName}`);
    if (!result || result.code !== 0) {
      throw new Error(`Falha ao reiniciar PM2: ${(result && (result.stderr || result.stdout)) || 'erro desconhecido'}`);
    }
    logSuccess(`Processo "${processName}" reiniciado com sucesso.`);
  } finally {
    if (client && typeof client.disconnect === 'function') {
      await client.disconnect().catch(() => {});
    }
  }
}

const pm2Command = new Command('pm2')
  .description('Gerenciamento, status e monitoramento remoto de processos PM2 via SSH')
  .addHelpText('after', `
Subcomandos:
  status   Exibe tabela com ID, nome, status, CPU, memória e contagem de restarts
  logs     Transmite as últimas linhas de log emitidas pelo processo remoto
  restart  Reinicia o processo PM2 associado no servidor sem efetuar novo deploy

Exemplos:
  $ jw pm2 status --server producao
  $ jw pm2 logs --server producao --lines 100
  $ jw pm2 restart --server producao
`);

pm2Command
  .command('status')
  .description('Lista os processos PM2 e consumo de recursos no servidor')
  .option('--server <name>', 'nome do servidor configurado')
  .option('--json', 'exibe a lista de processos em formato JSON')
  .action((cmdOptions) => runPm2Status({ serverName: cmdOptions.server, json: Boolean(cmdOptions.json) }));

pm2Command
  .command('logs')
  .description('Exibe os logs recentes do processo PM2 no servidor')
  .option('--server <name>', 'nome do servidor configurado')
  .option('--lines <number>', 'quantidade de linhas a exibir (padrão: 50)', '50')
  .option('--process <name>', 'nome ou ID do processo PM2 (opcional se já configurado no .jw)')
  .action((cmdOptions) =>
    runPm2Logs({
      serverName: cmdOptions.server,
      lines: parseInt(cmdOptions.lines, 10) || 50,
      process: cmdOptions.process,
    })
  );

pm2Command
  .command('restart')
  .description('Reinicia um processo PM2 remoto sem realizar deploy')
  .option('--server <name>', 'nome do servidor configurado')
  .option('--process <name>', 'nome ou ID do processo PM2 (opcional se já configurado no .jw)')
  .action((cmdOptions) =>
    runPm2Restart({
      serverName: cmdOptions.server,
      process: cmdOptions.process,
    })
  );

module.exports = pm2Command;
module.exports.parsePm2Processes = parsePm2Processes;
module.exports.runPm2Status = runPm2Status;
module.exports.runPm2Logs = runPm2Logs;
module.exports.runPm2Restart = runPm2Restart;

