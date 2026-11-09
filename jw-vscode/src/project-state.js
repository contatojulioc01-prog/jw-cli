const fs = require('fs');
const os = require('os');
const path = require('path');

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    return { __error: error.message };
  }
}

function globalConfigPath(env = process.env) {
  const base = env.JW_CONFIG_HOME
    || (env.APPDATA ? path.join(env.APPDATA, 'jw') : path.join(os.homedir(), '.config', 'jw'));
  return path.join(base, 'config.json');
}

function pendingCommitCount(state) {
  if (!state || !Array.isArray(state.commits)) return 0;
  return state.commits.filter((commit) => !commit.pushedAt && !commit.pushed).length;
}

function pendingCommitCountForServer(state, serverName) {
  if (!state || !Array.isArray(state.commits)) return 0;
  if (!serverName) return pendingCommitCount(state);
  return state.commits.filter((commit) => {
    if (Array.isArray(commit.pushedTo)) {
      return !commit.pushedTo.some((name) => name.toLowerCase() === String(serverName).toLowerCase());
    }
    return !commit.pushed;
  }).length;
}

function describePm2(pm2) {
  if (!pm2) return 'Não configurado';
  if (pm2.process !== undefined) return `Processo ${pm2.process}`;
  if (pm2.startArguments) return 'Será criado no primeiro deploy';
  return 'Não configurado';
}

function describeBackup(backup) {
  if (backup && backup.enabled === false) return 'Desativado';
  const folder = backup && backup.folder || 'BKP';
  return `Ativado · ${folder} · tar.gz`;
}

function readProjectState(rootPath, env = process.env) {
  if (!rootPath) return { hasWorkspace: false, initialized: false };
  const config = readJson(path.join(rootPath, '.jw'));
  const state = readJson(path.join(rootPath, '.jwdata', 'state.json'), {});
  const globals = readJson(globalConfigPath(env), { servers: [] });
  if (!config) {
    return {
      hasWorkspace: true,
      initialized: false,
      globalServers: Array.isArray(globals.servers) ? globals.servers.length : 0,
    };
  }
  if (config.__error) {
    return {
      hasWorkspace: true,
      initialized: true,
      configError: config.__error,
    };
  }
  const serverNames = Array.isArray(config.servers) && config.servers.length
    ? config.servers : (config.server ? [config.server] : []);
  const normalizeDestination = (value) => value.replace(/\\/g, '/').replace(/\/+/g, '/');
  const destinations = serverNames.map((name) => {
    const serverRemote = config.remoteByServer && config.remoteByServer[name];
    const remotePath = serverRemote && serverRemote.remotePath
      || config.remote && config.remote.remotePath;
    const destination = remotePath
      ? normalizeDestination([remotePath, config.deployFolder].filter(Boolean).join('/'))
      : 'Não definido';
    return serverNames.length > 1 ? `${name}: ${destination}` : destination;
  });
  const destination = destinations.join(' · ')
    || (config.remote && config.remote.remotePath
      ? normalizeDestination([config.remote.remotePath, config.deployFolder].filter(Boolean).join('/'))
      : 'Não definido');
  const globalServers = Array.isArray(globals.servers) ? globals.servers : [];
  const systems = serverNames.map((name) => {
    const server = globalServers.find((item) => item.name.toLowerCase() === name.toLowerCase());
    return `${name}: ${server && server.os || config.remote && config.remote.os || 'não definido'}`;
  });
  const pm2Entries = config.pm2ByServer
    ? serverNames.map((name) => `${name}: ${describePm2(config.pm2ByServer[name])}`)
    : [describePm2(config.pm2)];
  const pendingByServer = {};
  for (const name of serverNames) {
    pendingByServer[name] = pendingCommitCountForServer(state, name);
  }
  return {
    hasWorkspace: true,
    initialized: true,
    server: serverNames.join(', ') || (config.remote && config.remote.host) || 'Configuração antiga',
    servers: serverNames,
    destination,
    os: systems.join(' · ') || config.remote && config.remote.os || 'Não definido',
    protocol: config.remote && config.remote.protocol,
    pm2: pm2Entries.join(' · '),
    backup: describeBackup(config.backup),
    pendingCommits: pendingCommitCount(state),
    pendingByServer,
    globalServers: globalServers.length,
  };
}

module.exports = {
  describeBackup,
  describePm2,
  globalConfigPath,
  pendingCommitCount,
  pendingCommitCountForServer,
  readProjectState,
};
