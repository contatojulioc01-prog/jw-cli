const { Command } = require('commander');
const { resolveServerOrGlobal } = require('../lib/project-config');
const { getRemoteClient } = require('../lib/remote');
const { logError, logInfo, logSuccess, logWarn } = require('../lib/logger');

function parseUsedPorts(output, os = 'linux') {
  const ports = new Set();
  const text = String(output || '');
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    if (os === 'windows') {
      // Formato netstat -ano: TCP 0.0.0.0:5000 0.0.0.0:0 LISTENING 1234
      const match = line.match(/(?:TCP|UDP)\s+(?:\[::\]|0\.0\.0\.0|127\.0\.0\.1|[\d.]+):(\d+)\s+.*LISTENING/i);
      if (match) ports.add(parseInt(match[1], 10));
    } else {
      // Formato Linux ss -tuln ou netstat -tuln: LISTEN 0 128 0.0.0.0:5000 ou *:5000
      const match = line.match(/(?:LISTEN|listening).*(?::|\*)(\d+)\s+/i) || line.match(/:(?:[\d.]+):(\d+)\s+/);
      if (match) ports.add(parseInt(match[1], 10));
    }
  }

  // Fallback genérico procurando por padrões :PORTA em estado LISTEN
  for (const line of lines) {
    if (/listen/i.test(line)) {
      const genericMatch = line.match(/:(\d{2,5})\b/);
      if (genericMatch) ports.add(parseInt(genericMatch[1], 10));
    }
  }

  return ports;
}

function suggestFreePorts(usedPorts, startPort = 5000, count = 5) {
  const suggestions = [];
  let candidate = Math.max(1024, startPort);

  while (suggestions.length < count && candidate <= 65535) {
    if (!usedPorts.has(candidate)) {
      suggestions.push(candidate);
    }
    candidate++;
  }

  return suggestions;
}

async function inspectPorts(client, remoteOs = 'linux') {
  let command = 'ss -tuln 2>/dev/null || netstat -tuln 2>/dev/null';
  if (remoteOs === 'windows') {
    command = 'netstat -ano | findstr LISTENING';
  }

  const result = await client.execCommand(command);
  const stdout = (result && result.stdout) || '';
  return parseUsedPorts(stdout, remoteOs);
}

async function openFirewallPort(client, port, remoteOs = 'linux', options = {}) {
  if (!options.quiet) {
    logInfo(`Configurando regra de firewall para a porta ${port} no servidor (${remoteOs})...`);
  }

  if (remoteOs === 'windows') {
    const ruleName = `JW-Deploy-Port-${port}`;
    const cmd = `powershell -Command "if (-not (Get-NetFirewallRule -DisplayName '${ruleName}' -ErrorAction SilentlyContinue)) { New-NetFirewallRule -DisplayName '${ruleName}' -Direction Inbound -Protocol TCP -LocalPort ${port} -Action Allow }"`;
    const res = await client.execCommand(cmd);
    if (!res || res.code !== 0) {
      throw new Error(`Falha ao abrir porta no firewall do Windows: ${(res && (res.stderr || res.stdout)) || 'erro desconhecido'}`);
    }
  } else {
    // Linux: tenta ufw se instalado, senão iptables
    const cmd = `if command -v ufw >/dev/null 2>&1; then ufw allow ${port}/tcp; elif command -v iptables >/dev/null 2>&1; then iptables -C INPUT -p tcp --dport ${port} -j ACCEPT 2>/dev/null || iptables -A INPUT -p tcp --dport ${port} -j ACCEPT; fi`;
    const res = await client.execCommand(cmd);
    if (!res || res.code !== 0) {
      if (!options.quiet) {
        logWarn(`Aviso: Verifique as permissões de superusuário (sudo) no firewall Linux: ${(res && (res.stderr || res.stdout)) || ''}`);
      }
    }
  }

  if (!options.quiet) {
    logSuccess(`Porta ${port}/TCP liberada com sucesso no firewall do servidor.`);
  }
}

async function runPortCommand(options = {}) {
  const cwd = options.cwd || process.cwd();
  const resolved = await resolveServerOrGlobal({
    cwd,
    serverName: options.serverName,
    serverConfig: options.serverConfig,
  });

  if (resolved.config.remote.protocol !== 'ssh') {
    throw new Error('Verificação e liberação de portas remotas requer conexão SSH.');
  }

  const clientFactory = options.clientFactory || getRemoteClient;
  const client = await clientFactory(resolved.config);
  const remoteOs = (resolved.config.remote && resolved.config.remote.os) || 'linux';

  try {
    if (options.open) {
      const portToOpen = parseInt(options.open, 10);
      if (isNaN(portToOpen) || portToOpen < 1 || portToOpen > 65535) {
        throw new Error(`Porta inválida para abertura no firewall: ${options.open}`);
      }
      await openFirewallPort(client, portToOpen, remoteOs, { quiet: Boolean(options.json) });
      const payload = { ok: true, server: resolved.serverName, os: remoteOs, openedPort: portToOpen };
      if (options.json) console.log(JSON.stringify(payload));
      return payload;
    }

    if (!options.json) {
      logInfo(`Verificando portas em uso no servidor "${resolved.serverName}" (${remoteOs})...`);
    }
    const usedPorts = await inspectPorts(client, remoteOs);
    const startPort = parseInt(options.start, 10) || 5000;
    const freePorts = suggestFreePorts(usedPorts, startPort, 5);

    const payload = {
      server: resolved.serverName,
      os: remoteOs,
      usedPorts: Array.from(usedPorts).sort((a, b) => a - b),
      freePorts,
    };

    if (options.json) {
      console.log(JSON.stringify(payload));
      return payload;
    }

    logSuccess(`\nPortas sugeridas disponíveis para uso em "${resolved.serverName}":`);
    console.log(freePorts.map((p) => `  ✓ Porta ${p}`).join('\n'));

    if (freePorts.length > 0) {
      logInfo(`\nDica: Para abrir a porta ${freePorts[0]} no firewall remoto, execute:`);
      logInfo(`  jw port --server ${resolved.serverName} --open ${freePorts[0]}`);
    }

    return payload;
  } finally {
    if (client && typeof client.disconnect === 'function') {
      await client.disconnect().catch(() => {});
    }
  }
}

const portCommand = new Command('port')
  .description('Verifica portas disponíveis e gerencia regras de firewall no servidor remoto')
  .option('--server <name>', 'servidor configurado')
  .option('--start <number>', 'porta inicial para busca de disponíveis (padrão: 5000)', '5000')
  .option('--open <port>', 'abre a porta indicada no firewall remoto (TCP)')
  .option('--json', 'exibe o resultado em formato JSON')
  .addHelpText('after', `
Exemplos:
  $ jw port --server producao               Lista portas livres a partir da 5000
  $ jw port --server producao --start 3000   Lista portas livres a partir da 3000
  $ jw port --server producao --open 5005    Abre a porta 5005 no firewall remoto
`)
  .action((cmdOptions) =>
    runPortCommand({
      serverName: cmdOptions.server,
      start: cmdOptions.start,
      open: cmdOptions.open,
      json: Boolean(cmdOptions.json),
    })
  );

module.exports = portCommand;
module.exports.parseUsedPorts = parseUsedPorts;
module.exports.suggestFreePorts = suggestFreePorts;
module.exports.inspectPorts = inspectPorts;
module.exports.openFirewallPort = openFirewallPort;
module.exports.runPortCommand = runPortCommand;

