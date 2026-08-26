const { Command } = require('commander');
const { logInfo, logSuccess } = require('../lib/logger');
const { loadConfig, saveConfig } = require('../lib/project-config');
const { getRemoteClient } = require('../lib/remote');

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function maskConfig(config) {
  const masked = JSON.parse(JSON.stringify(config));
  if (masked.remote && masked.remote.auth && masked.remote.auth.type === 'password') {
    masked.remote.auth.password = '********';
  }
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
  const value = parseConfigValue(rawValue);
  setConfigValue(config, keyPath, value);
  await saveConfig(cwd, config);
  logSuccess(`Configuração atualizada: ${keyPath}`);
  return config;
}

async function runTestConnection(options = {}) {
  const cwd = options.cwd || process.cwd();
  const clientFactory = options.clientFactory || getRemoteClient;
  const config = await loadConfig(cwd);
  const client = await clientFactory(config);
  try {
    const entries = await client.list(config.remote.remotePath);
    logSuccess(`Conexão ${config.remote.protocol.toUpperCase()} realizada com sucesso.`);
    logInfo(`Conteúdo de ${config.remote.remotePath}:`);
    if (entries.length === 0) logInfo('  (diretório vazio)');
    for (const entry of entries) {
      const marker = entry.type === 'directory' ? 'd' : '-';
      logInfo(`  ${marker} ${entry.name}`);
    }
    return entries;
  } finally {
    await client.disconnect();
  }
}

const command = new Command('config')
  .description('Consulta ou altera a configuração')
  .action(() => runShowConfig());

command
  .command('set <keyPath> <value>')
  .description('Altera um valor específico no arquivo .jw')
  .action((keyPath, value) => runSetConfig(keyPath, value));

command
  .command('test-connection')
  .description('Testa a conexão e lista o caminho remoto configurado')
  .action(() => runTestConnection());

module.exports = command;
module.exports.maskConfig = maskConfig;
module.exports.parseConfigValue = parseConfigValue;
module.exports.runSetConfig = runSetConfig;
module.exports.runShowConfig = runShowConfig;
module.exports.runTestConnection = runTestConnection;
module.exports.setConfigValue = setConfigValue;
