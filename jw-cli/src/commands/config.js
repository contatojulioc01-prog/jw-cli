const { Command } = require('commander');
const { logInfo, logSuccess } = require('../lib/logger');
const {
  configuredServerNames, loadConfig, loadStoredConfig, resolveServerOrGlobal, saveConfig,
} = require('../lib/project-config');
const { readPm2Processes } = require('./init');
const { getRemoteClient } = require('../lib/remote');
const {
  findServer, loadServerConfig, maskServer, serverConfigPath, upsertServer,
} = require('../lib/server-config');

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ADD_SERVER = '__add_server__';

function required(value) {
  return String(value || '').trim() ? true : 'Este campo é obrigatório.';
}

function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535
    ? true : 'Informe uma porta entre 1 e 65535.';
}

const { loadPrompt } = require('../lib/prompt');

function buildServerQuestions(existing = {}) {
  return [
    {
      type: 'list', name: 'protocol', message: 'Protocolo de conexão:',
      choices: ['ssh', 'ftp'], default: existing.protocol || 'ssh',
    },
    {
      type: 'input', name: 'host', message: 'Host remoto:',
      default: existing.host, validate: required, filter: (value) => String(value).trim(),
    },
    {
      type: 'input', name: 'port', message: 'Porta:',
      default: (answers) => existing.port || (answers.protocol === 'ssh' ? 22 : 21),
      validate: validPort, filter: (value) => Number(value),
    },
    {
      type: 'input', name: 'user', message: 'Usuário:',
      default: existing.user, validate: required, filter: (value) => String(value).trim(),
    },
    {
      type: 'list', name: 'os', message: 'Sistema operacional do servidor:',
      choices: [
        { name: 'Linux', value: 'linux' },
        { name: 'Windows', value: 'windows' },
      ],
      default: existing.os || 'linux',
    },
    {
      type: 'list', name: 'authType', message: 'Tipo de autenticação SSH:',
      choices: [{ name: 'Chave privada', value: 'key' }, { name: 'Senha', value: 'password' }],
      default: existing.auth && existing.auth.type || 'password',
      when: (answers) => answers.protocol === 'ssh',
    },
    {
      type: 'input', name: 'keyPath', message: 'Caminho da chave privada:',
      default: existing.auth && existing.auth.keyPath || '~/.ssh/id_rsa',
      validate: required, filter: (value) => String(value).trim(),
      when: (answers) => answers.protocol === 'ssh' && answers.authType === 'key',
    },
    {
      type: 'password', name: 'password', message: 'Senha:', mask: '*',
      default: existing.auth && existing.auth.password, validate: required,
      when: (answers) => answers.protocol === 'ftp' || answers.authType === 'password',
    },
  ];
}

function maskConfig(config) {
  const masked = JSON.parse(JSON.stringify(config));
  if (masked.remote && masked.remote.auth && masked.remote.auth.type === 'password') {
    masked.remote.auth.password = '********';
  }
  return masked;
}

async function runServerConfig(options = {}) {
  const prompt = options.prompt || await loadPrompt();
  const storageOptions = options.serverConfig || {};
  const globalConfig = await loadServerConfig(storageOptions);
  let existing;
  if (globalConfig.servers.length > 0) {
    const { serverAction } = await prompt([{
      type: 'list', name: 'serverAction', message: 'Qual servidor deseja configurar?',
      choices: [
        { name: '+ Adicionar novo servidor', value: ADD_SERVER },
        ...globalConfig.servers.map((server) => ({ name: `Editar: ${server.name}`, value: server.name })),
      ],
    }]);
    if (serverAction !== ADD_SERVER) existing = findServer(globalConfig, serverAction);
  }

  let name = existing && existing.name;
  if (!name) {
    ({ name } = await prompt([{
      type: 'input', name: 'name', message: 'Nome para identificar o servidor:',
      validate: required, filter: (value) => String(value).trim(),
    }]));
  }
  const answers = await prompt(buildServerQuestions(existing));
  const authType = answers.protocol === 'ftp' ? 'password' : answers.authType;
  const auth = authType === 'key'
    ? { type: 'key', keyPath: answers.keyPath }
    : { type: 'password', password: answers.password };
  const server = await upsertServer({ name, ...answers, auth, authType: undefined }, storageOptions);
  logSuccess(`Servidor salvo: ${server.name}`);
  logInfo(`Credenciais globais: ${serverConfigPath(storageOptions)}`);
  return maskServer(server);
}

async function runListServers(options = {}) {
  const config = await loadServerConfig(options.serverConfig || {});
  const masked = config.servers.map(maskServer);
  console.log(JSON.stringify(masked, null, 2));
  return masked;
}

function parseConfigValue(value) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function setConfigValue(config, keyPath, value) {
  const keys = String(keyPath).split('.');
  if (keys.some((key) => !key || FORBIDDEN_KEYS.has(key))) throw new Error(`Caminho de configuração inválido: ${keyPath}`);
  let target = config;
  for (const key of keys.slice(0, -1)) {
    if (target[key] === undefined) target[key] = {};
    if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) {
      throw new Error(`Não é possível definir uma chave dentro de ${key}.`);
    }
    target = target[key];
  }
  target[keys.at(-1)] = value;
  return config;
}

async function runShowConfig(options = {}) {
  const config = await loadConfig(options.cwd || process.cwd());
  const masked = maskConfig(config);
  console.log(JSON.stringify(masked, null, 2));
  return masked;
}

async function runSetConfig(keyPath, rawValue, options = {}) {
  const cwd = options.cwd || process.cwd();
  const config = await loadConfig(cwd);
  if (config.server && /^(remote\.)?(protocol|host|port|user|auth)(\.|$)/.test(String(keyPath))) {
    throw new Error(`As credenciais deste projeto vêm do servidor global ${config.server}. Execute jw config para alterá-las.`);
  }
  const value = parseConfigValue(rawValue);
  setConfigValue(config, keyPath, value);
  await saveConfig(cwd, config);
  logSuccess(`Configuração atualizada: ${keyPath}`);
  return config;
}

async function runTestConnection(options = {}) {
  const cwd = options.cwd || process.cwd();
  const clientFactory = options.clientFactory || getRemoteClient;
  let config;
  let serverName;
  if (options.serverName) {
    const resolved = await resolveServerOrGlobal({
      cwd,
      serverName: options.serverName,
      serverConfig: options.serverConfig,
    });
    config = resolved.config;
    serverName = resolved.serverName;
  } else {
    config = await loadConfig(cwd);
    serverName = config.server || (config.remote && config.remote.host) || 'padrão';
  }
  const targetPath = options.remotePath || (config.remote && config.remote.remotePath);
  const client = await clientFactory(config);
  try {
    let entries = [];
    if (targetPath) {
      entries = await client.list(targetPath);
    } else if (config.remote.protocol === 'ssh' && typeof client.execCommand === 'function') {
      await client.execCommand('echo jw-ok');
    } else if (typeof client.list === 'function') {
      entries = await client.list('.');
    }
    if (options.json) {
      const payload = {
        ok: true,
        server: serverName,
        protocol: config.remote.protocol,
        host: config.remote.host,
        port: config.remote.port,
        os: config.remote.os || 'linux',
        remotePath: targetPath || null,
        entriesCount: entries.length,
      };
      console.log(JSON.stringify(payload));
      return payload;
    }
    logSuccess(`Conexão ${config.remote.protocol.toUpperCase()} realizada com sucesso.`);
    if (targetPath) {
      logInfo(`Conteúdo de ${targetPath}:`);
      if (entries.length === 0) logInfo('  (diretório vazio)');
      for (const entry of entries) {
        const marker = entry.type === 'directory' ? 'd' : '-';
        logInfo(`  ${marker} ${entry.name}`);
      }
    }
    return entries;
  } finally {
    await client.disconnect();
  }
}

function isPm2Id(value) {
  return Number.isInteger(value) && value >= 0;
}

async function runMigratePm2(options = {}) {
  const cwd = options.cwd || process.cwd();
  const clientFactory = options.clientFactory || getRemoteClient;
  const storedConfig = await loadStoredConfig(cwd);
  const serverNames = configuredServerNames(storedConfig);
  const targets = serverNames.length > 0 ? serverNames : [undefined];
  const migrations = [];

  for (const serverName of targets) {
    const config = await loadConfig(cwd, { serverName, serverConfig: options.serverConfig });
    if (!config.pm2 || !isPm2Id(config.pm2.process)) continue;
    if (!config.remote || config.remote.protocol !== 'ssh') {
      throw new Error(`O processo PM2 de ${serverName || 'este projeto'} requer conexão SSH.`);
    }

    let client;
    try {
      client = await clientFactory(config);
      const processId = Number(config.pm2.process);
      const process = (await readPm2Processes(client)).find((item) => item.id === processId);
      if (!process) {
        throw new Error(`O processo PM2 com ID ${processId} não foi encontrado em ${serverName || 'este projeto'}.`);
      }
      migrations.push({ serverName, name: process.name });
    } finally {
      if (client) await client.disconnect().catch(() => {});
    }
  }

  if (migrations.length === 0) {
    logInfo('Nenhum ID de processo PM2 precisa ser migrado.');
    return [];
  }

  for (const migration of migrations) {
    if (migration.serverName) {
      storedConfig.pm2ByServer[migration.serverName].process = migration.name;
    } else {
      storedConfig.pm2.process = migration.name;
    }
    logSuccess(`PM2 de ${migration.serverName || 'este projeto'} atualizado para: ${migration.name}`);
  }
  await saveConfig(cwd, storedConfig);
  return migrations;
}

const command = new Command('config')
  .description('Gerencia servidores e configurações')
  .action(() => runServerConfig());

command
  .command('list')
  .description('Lista servidores globais com credenciais mascaradas')
  .action(() => runListServers());

command
  .command('project')
  .description('Exibe a configuração resolvida do projeto atual')
  .action(() => runShowConfig());

command
  .command('set <keyPath> <value>')
  .description('Altera um valor específico no arquivo .jw')
  .action((keyPath, value) => runSetConfig(keyPath, value));

command
  .command('test-connection')
  .description('Testa a conexão e lista o caminho remoto configurado')
  .option('--server <name>', 'nome do servidor para testar (projeto ou global)')
  .option('--remote-path <path>', 'caminho remoto opcional para validar listagem')
  .option('--json', 'exibe o resultado em formato JSON')
  .action((cmdOptions) => runTestConnection({
    serverName: cmdOptions.server,
    remotePath: cmdOptions.remotePath,
    json: Boolean(cmdOptions.json),
  }));

command
  .command('migrate-pm2')
  .description('Substitui IDs PM2 antigos pelos nomes atuais dos processos')
  .action(() => runMigratePm2());

module.exports = command;
module.exports.maskConfig = maskConfig;
module.exports.buildServerQuestions = buildServerQuestions;
module.exports.parseConfigValue = parseConfigValue;
module.exports.runListServers = runListServers;
module.exports.runMigratePm2 = runMigratePm2;
module.exports.runServerConfig = runServerConfig;
module.exports.runSetConfig = runSetConfig;
module.exports.runShowConfig = runShowConfig;
module.exports.runTestConnection = runTestConnection;
module.exports.setConfigValue = setConfigValue;
module.exports.isPm2Id = isPm2Id;
