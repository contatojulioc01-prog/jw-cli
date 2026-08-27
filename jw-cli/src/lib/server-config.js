const fs = require('fs/promises');
const os = require('os');
const path = require('path');

function serverConfigDirectory(options = {}) {
  if (options.directory) return path.resolve(options.directory);
  if (process.env.JW_CONFIG_HOME) return path.resolve(process.env.JW_CONFIG_HOME);
  const appData = process.env.APPDATA || path.join(os.homedir(), '.config');
  return path.join(appData, 'jw');
}

function serverConfigPath(options = {}) {
  return path.join(serverConfigDirectory(options), 'config.json');
}

function validateServer(server) {
  if (!server || !String(server.name || '').trim()) throw new Error('Nome do servidor é obrigatório.');
  if (!['ssh', 'ftp'].includes(server.protocol)) throw new Error('Protocolo do servidor inválido.');
  if (!String(server.host || '').trim()) throw new Error('Host do servidor é obrigatório.');
  const port = Number(server.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Porta do servidor inválida.');
  if (!String(server.user || '').trim()) throw new Error('Usuário do servidor é obrigatório.');
  if (!server.auth || !['password', 'key'].includes(server.auth.type)) throw new Error('Autenticação do servidor inválida.');
  if (server.auth.type === 'password' && !String(server.auth.password || '')) throw new Error('Senha do servidor é obrigatória.');
  if (server.auth.type === 'key' && !String(server.auth.keyPath || '').trim()) throw new Error('Caminho da chave é obrigatório.');
  const serverOs = server.os === undefined || server.os === null || server.os === ''
    ? undefined : String(server.os).toLowerCase();
  if (serverOs && !['linux', 'windows'].includes(serverOs)) {
    throw new Error('Sistema operacional do servidor inválido.');
  }
  return {
    name: String(server.name).trim(), protocol: server.protocol,
    host: String(server.host).trim(), port, user: String(server.user).trim(),
    auth: { ...server.auth },
    ...(serverOs ? { os: serverOs } : {}),
  };
}

async function loadServerConfig(options = {}) {
  try {
    const data = JSON.parse(await fs.readFile(serverConfigPath(options), 'utf8'));
    if (!data || !Array.isArray(data.servers)) throw new Error('Formato inválido.');
    return { version: 1, servers: data.servers.map(validateServer) };
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, servers: [] };
    if (error instanceof SyntaxError || error.message === 'Formato inválido.') {
      throw new Error(`Configuração global inválida: ${serverConfigPath(options)}`);
    }
    throw error;
  }
}

async function saveServerConfig(config, options = {}) {
  const directory = serverConfigDirectory(options);
  const target = serverConfigPath(options);
  const temporary = `${target}.tmp`;
  const normalized = {
    version: 1,
    servers: (config.servers || []).map(validateServer),
  };
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(temporary, `${JSON.stringify(normalized, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, target);
  await fs.chmod(target, 0o600).catch(() => {});
  return normalized;
}

async function upsertServer(server, options = {}) {
  const config = await loadServerConfig(options);
  const normalized = validateServer(server);
  const index = config.servers.findIndex((item) => item.name.toLowerCase() === normalized.name.toLowerCase());
  if (index === -1) config.servers.push(normalized);
  else config.servers[index] = normalized;
  config.servers.sort((left, right) => left.name.localeCompare(right.name));
  await saveServerConfig(config, options);
  return normalized;
}

function findServer(config, name) {
  return config.servers.find((server) => server.name.toLowerCase() === String(name).toLowerCase());
}

function maskServer(server) {
  const masked = JSON.parse(JSON.stringify(server));
  if (masked.auth && masked.auth.type === 'password') masked.auth.password = '********';
  return masked;
}

module.exports = {
  findServer,
  loadServerConfig,
  maskServer,
  saveServerConfig,
  serverConfigDirectory,
  serverConfigPath,
  upsertServer,
  validateServer,
};
