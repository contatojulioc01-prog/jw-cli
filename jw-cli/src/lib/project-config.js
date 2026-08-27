const fs = require('fs/promises');
const path = require('path');
const { findServer, loadServerConfig } = require('./server-config');

function projectConfigForSave(config) {
  const stored = JSON.parse(JSON.stringify(config));
  if (Array.isArray(stored.servers) && stored.remoteByServer) {
    delete stored.remote;
  } else if ((stored.server || Array.isArray(stored.servers)) && stored.remote) {
    stored.remote = {
      remotePath: stored.remote.remotePath,
      os: stored.remote.os,
    };
  }
  if (Array.isArray(stored.servers)) {
    delete stored.server;
    delete stored.pm2;
  }
  return stored;
}

function configuredServerNames(config) {
  if (Array.isArray(config.servers)) {
    return [...new Set(config.servers.map((name) => String(name).trim()).filter(Boolean))];
  }
  return config.server ? [String(config.server)] : [];
}

async function resolveServer(config, options = {}) {
  const serverNames = configuredServerNames(config);
  if (serverNames.length === 0) return config;
  const selectedName = options.serverName || serverNames[0];
  const selected = serverNames.find((name) => name.toLowerCase() === String(selectedName).toLowerCase());
  if (!selected) {
    throw new Error(`O servidor ${selectedName} não está selecionado neste projeto.`);
  }
  const globalConfig = await loadServerConfig(options.serverConfig);
  const server = findServer(globalConfig, selected);
  if (!server) {
    throw new Error(`Servidor global não encontrado: ${selected}. Execute jw config para cadastrá-lo.`);
  }
  const { name, ...credentials } = server;
  const selectedRemote = config.remoteByServer && config.remoteByServer[selected];
  return {
    ...config,
    server: server.name,
    servers: serverNames,
    remote: { ...(config.remote || {}), ...(selectedRemote || {}), ...credentials },
    pm2: config.pm2ByServer && config.pm2ByServer[selected] || config.pm2,
  };
}

async function loadStoredConfig(rootPath) {
  try {
    return JSON.parse(await fs.readFile(path.join(rootPath, '.jw'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Projeto não inicializado. Execute `jw init` primeiro.');
    if (error instanceof SyntaxError) throw new Error('Configuração inválida no arquivo .jw.');
    throw error;
  }
}

async function loadConfig(rootPath, options = {}) {
  return resolveServer(await loadStoredConfig(rootPath), options);
}

async function saveConfig(rootPath, config) {
  const configPath = path.join(rootPath, '.jw');
  const temporaryPath = `${configPath}.tmp`;
  const stored = projectConfigForSave(config);
  await fs.writeFile(temporaryPath, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
  await fs.rename(temporaryPath, configPath);
}

module.exports = {
  configuredServerNames,
  loadConfig,
  loadStoredConfig,
  projectConfigForSave,
  resolveServer,
  saveConfig,
};
