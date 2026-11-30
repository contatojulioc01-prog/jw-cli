const fs = require('fs');
const os = require('os');
const path = require('path');
const { globalConfigPath } = require('./project-state');

const DEFAULT_IGNORE = ['node_modules/', '.jw', '.jwdata/', '.env', '*.log', ''].join('\n');
const DEFAULT_STATE = { lastCommit: null, commits: [] };
const IGNORED_SCAN_DIRS = new Set(['node_modules', '.git', '.jwdata', '.vscode', '.idea', 'obj', '.vs']);

function sanitizeSlug(value, fallback = 'minha-app') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function validDeployFolder(value) {
  const folder = String(value || '').trim();
  return Boolean(folder && folder !== '.' && folder !== '..' && !/[\\/:*?"<>|]/.test(folder));
}

function normalizeDeployPaths(input) {
  const rawList = Array.isArray(input)
    ? input
    : String(input || '').split(/[,;\n]/);
  const cleaned = rawList
    .map((item) => String(item || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .map((item) => (item === '' ? '' : (item === '.' ? '.' : item.replace(/^\.\//, ''))))
    .filter(Boolean);
  return cleaned.length > 0 ? [...new Set(cleaned)] : ['.'];
}

function loadGlobalConfigRaw(env = process.env) {
  const filePath = globalConfigPath(env);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.servers)) {
      return { version: 1, servers: [] };
    }
    return { version: 1, servers: parsed.servers };
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, servers: [] };
    throw new Error(`Configuração global inválida em ${filePath}: ${error.message}`);
  }
}

function saveGlobalConfigRaw(config, env = process.env) {
  const filePath = globalConfigPath(env);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify({ version: 1, servers: config.servers }, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, filePath);
  return filePath;
}

function maskServerForUi(server) {
  const auth = server.auth || { type: 'password', password: '' };
  return {
    name: server.name,
    protocol: server.protocol || 'ssh',
    host: server.host || '',
    port: Number(server.port) || (server.protocol === 'ftp' ? 21 : 22),
    user: server.user || '',
    os: server.os || 'linux',
    authType: auth.type || 'password',
    keyPath: auth.type === 'key' ? (auth.keyPath || '') : '',
    hasPassword: auth.type === 'password' && Boolean(auth.password),
  };
}

function listGlobalServersForUi(env = process.env) {
  const raw = loadGlobalConfigRaw(env);
  return raw.servers.map(maskServerForUi);
}

function upsertGlobalServer(input, env = process.env) {
  if (!input || typeof input !== 'object') throw new Error('Dados do servidor inválidos.');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Informe o nome do servidor (ex.: DEV, PROD).');
  const protocol = String(input.protocol || 'ssh').toLowerCase();
  if (!['ssh', 'ftp'].includes(protocol)) throw new Error('Protocolo deve ser ssh ou ftp.');
  const host = String(input.host || '').trim();
  if (!host) throw new Error('Informe o host ou IP do servidor.');
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Informe uma porta válida entre 1 e 65535.');
  }
  const user = String(input.user || '').trim();
  if (!user) throw new Error('Informe o usuário de conexão.');
  const serverOs = String(input.os || 'linux').toLowerCase();
  if (!['linux', 'windows'].includes(serverOs)) {
    throw new Error('Sistema operacional deve ser linux ou windows.');
  }

  const raw = loadGlobalConfigRaw(env);
  const originalName = String(input.originalName || name).trim();
  const existingIndex = raw.servers.findIndex(
    (item) => item.name.toLowerCase() === originalName.toLowerCase()
  );
  const existing = existingIndex >= 0 ? raw.servers[existingIndex] : null;

  // Evita colisão ao renomear para outro servidor já existente
  if (
    originalName.toLowerCase() !== name.toLowerCase()
    && raw.servers.some((item) => item.name.toLowerCase() === name.toLowerCase())
  ) {
    throw new Error(`Já existe um servidor cadastrado com o nome "${name}".`);
  }

  const authType = protocol === 'ftp' ? 'password' : String(input.authType || 'password').toLowerCase();
  let auth;
  if (authType === 'key') {
    const keyPath = String(input.keyPath || '').trim();
    if (!keyPath) throw new Error('Informe o caminho da chave privada SSH.');
    auth = { type: 'key', keyPath };
  } else {
    const newPassword = String(input.password || '');
    const existingPassword = existing && existing.auth && existing.auth.type === 'password'
      ? existing.auth.password
      : '';
    const finalPassword = newPassword || existingPassword;
    if (!finalPassword) throw new Error('Informe a senha do servidor.');
    auth = { type: 'password', password: finalPassword };
  }

  const normalized = {
    name,
    protocol,
    host,
    port,
    user,
    auth,
    os: serverOs,
  };

  if (existingIndex >= 0) {
    raw.servers[existingIndex] = normalized;
  } else {
    raw.servers.push(normalized);
  }

  saveGlobalConfigRaw(raw, env);
  return maskServerForUi(normalized);
}

function deleteGlobalServer(serverName, env = process.env) {
  const target = String(serverName || '').trim().toLowerCase();
  if (!target) throw new Error('Informe o servidor a remover.');
  const raw = loadGlobalConfigRaw(env);
  const next = raw.servers.filter((item) => item.name.toLowerCase() !== target);
  if (next.length === raw.servers.length) {
    throw new Error(`Servidor "${serverName}" não encontrado.`);
  }
  saveGlobalConfigRaw({ version: 1, servers: next }, env);
  return next.map(maskServerForUi);
}

function readExistingProjectConfig(rootPath) {
  if (!rootPath) return null;
  const configPath = path.join(rootPath, '.jw');
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    return { __error: error.message };
  }
}

function scanEntryInDirectory(dirPath, relativePrefix = '', depth = 0, maxDepth = 3) {
  if (depth > maxDepth) return null;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }

  const fileNames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
  const priorityFiles = [
    { file: 'ecosystem.config.js', type: 'ecosystem' },
    { file: 'ecosystem.config.cjs', type: 'ecosystem' },
    { file: 'server.js', type: 'node' },
    { file: 'index.js', type: 'node' },
    { file: 'main.js', type: 'node' },
    { file: 'app.js', type: 'node' },
  ];

  for (const candidate of priorityFiles) {
    if (fileNames.has(candidate.file)) {
      const rel = relativePrefix ? `${relativePrefix}/${candidate.file}` : candidate.file;
      return { type: candidate.type, entry: rel };
    }
  }

  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.runtimeconfig.json')) {
      const dllName = `${entry.name.slice(0, -'.runtimeconfig.json'.length)}.dll`;
      if (fileNames.has(dllName)) {
        const rel = relativePrefix ? `${relativePrefix}/${dllName}` : dllName;
        return { type: 'dotnet', entry: rel };
      }
    }
  }

  const subDirs = entries
    .filter((e) => e.isDirectory() && !IGNORED_SCAN_DIRS.has(e.name))
    .sort((a, b) => {
      const p1 = ['publish', 'dist', 'build', 'backend', 'out'].includes(a.name) ? -1 : 1;
      const p2 = ['publish', 'dist', 'build', 'backend', 'out'].includes(b.name) ? -1 : 1;
      return p1 - p2;
    });

  for (const subDir of subDirs) {
    const found = scanEntryInDirectory(
      path.join(dirPath, subDir.name),
      relativePrefix ? `${relativePrefix}/${subDir.name}` : subDir.name,
      depth + 1,
      maxDepth
    );
    if (found) return found;
  }
  return null;
}

function buildPm2StartCommand(type, entry, processName, remoteOs = 'linux') {
  const safeName = sanitizeSlug(processName, 'app');
  const cleanEntry = String(entry || '').trim();
  if (type === 'ecosystem') {
    return cleanEntry || 'ecosystem.config.js';
  }
  if (type === 'dotnet') {
    const dll = cleanEntry || `${safeName}.dll`;
    if (remoteOs === 'windows') {
      return `dotnet --name ${safeName} -- ${dll}`;
    }
    return `dotnet --name ${safeName} -- ${dll}`;
  }
  if (type === 'node') {
    const script = cleanEntry || 'server.js';
    return `${script} --name ${safeName}`;
  }
  return '';
}

function detectWorkspaceMetadata(rootPath) {
  const fallbackName = rootPath ? sanitizeSlug(path.basename(rootPath)) : 'minha-app';
  const username = (() => {
    try {
      return os.userInfo().username || 'dev';
    } catch {
      return 'dev';
    }
  })();

  if (!rootPath || !fs.existsSync(rootPath)) {
    return {
      projectName: fallbackName,
      username,
      detectedType: 'node',
      detectedEntry: 'server.js',
      detectedLabel: 'Projeto Node.js',
      suggestedDeployPath: ['.'],
      workspaceFolders: ['.'],
      suggestedPreDeploy: '',
      suggestedNpmInstall: false,
      pm2Suggestions: {
        linux: buildPm2StartCommand('node', 'server.js', fallbackName, 'linux'),
        windows: buildPm2StartCommand('node', 'server.js', fallbackName, 'windows'),
      },
    };
  }

  let topEntries = [];
  try {
    topEntries = fs.readdirSync(rootPath, { withFileTypes: true });
  } catch {
    topEntries = [];
  }

  const dirs = topEntries
    .filter((e) => e.isDirectory() && !IGNORED_SCAN_DIRS.has(e.name) && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

  const workspaceFolders = ['.', ...dirs];
  const preferredDirs = ['publish', 'dist', 'build', 'backend', 'api', 'server'];
  const suggestedDir = preferredDirs.find((d) => dirs.includes(d));
  const suggestedDeployPath = suggestedDir ? [suggestedDir] : ['.'];

  let hasPackageJson = fs.existsSync(path.join(rootPath, 'package.json'));
  let hasBuildScript = false;
  let hasCsproj = topEntries.some((e) => e.isFile() && e.name.endsWith('.csproj'));

  if (!hasCsproj) {
    for (const d of dirs.slice(0, 8)) {
      try {
        const subEntries = fs.readdirSync(path.join(rootPath, d));
        if (subEntries.some((f) => f.endsWith('.csproj'))) {
          hasCsproj = true;
          break;
        }
        if (!hasPackageJson && subEntries.includes('package.json')) {
          hasPackageJson = true;
        }
      } catch {
        // ignora erros de leitura
      }
    }
  }

  if (hasPackageJson) {
    try {
      const pkgPath = fs.existsSync(path.join(rootPath, 'package.json'))
        ? path.join(rootPath, 'package.json')
        : path.join(rootPath, suggestedDir || '', 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        hasBuildScript = Boolean(pkg && pkg.scripts && pkg.scripts.build);
      }
    } catch {
      // ignora
    }
  }

  // Primeiro busca dentro da pasta de deploy sugerida, depois na raiz
  let detected = null;
  if (suggestedDir) {
    detected = scanEntryInDirectory(path.join(rootPath, suggestedDir), '', 0, 2);
  }
  if (!detected) {
    detected = scanEntryInDirectory(rootPath, '', 0, 2);
  }

  let detectedType = 'static';
  let detectedEntry = '';
  let detectedLabel = 'Arquivos Estáticos / Personalizado';

  if (detected) {
    detectedType = detected.type;
    detectedEntry = detected.entry;
    if (detected.type === 'ecosystem') {
      detectedLabel = `PM2 Ecosystem (${detected.entry})`;
    } else if (detected.type === 'dotnet') {
      detectedLabel = `ASP.NET Core (${detected.entry})`;
    } else {
      detectedLabel = `Node.js (${detected.entry})`;
    }
  } else if (hasCsproj) {
    detectedType = 'dotnet';
    detectedEntry = `${fallbackName}.dll`;
    detectedLabel = 'ASP.NET Core (detectado via .csproj)';
  } else if (hasPackageJson) {
    detectedType = 'node';
    detectedEntry = 'dist/server.js';
    detectedLabel = 'Node.js (detectado via package.json)';
  }

  const suggestedPreDeploy = hasCsproj
    ? 'dotnet publish -c Release -o publish'
    : (hasBuildScript ? 'npm run build' : '');

  return {
    projectName: fallbackName,
    username,
    detectedType,
    detectedEntry,
    detectedLabel,
    suggestedDeployPath,
    workspaceFolders,
    suggestedPreDeploy,
    suggestedNpmInstall: hasPackageJson && !hasCsproj,
    pm2Suggestions: {
      linux: buildPm2StartCommand(detectedType, detectedEntry, fallbackName, 'linux'),
      windows: buildPm2StartCommand(detectedType, detectedEntry, fallbackName, 'windows'),
    },
  };
}

function saveProjectConfig(rootPath, payload) {
  if (!rootPath) throw new Error('Nenhuma pasta de workspace aberta no VS Code.');
  if (!payload || typeof payload !== 'object') throw new Error('Configuração do projeto inválida.');

  const servers = Array.isArray(payload.servers)
    ? [...new Set(payload.servers.map((s) => String(s || '').trim()).filter(Boolean))]
    : [];
  if (servers.length === 0) {
    throw new Error('Selecione pelo menos um servidor de destino.');
  }

  const deployPath = normalizeDeployPaths(payload.deployPath);
  const deployFolder = String(payload.deployFolder || '').trim();
  if (!validDeployFolder(deployFolder)) {
    throw new Error('Informe um nome válido para a pasta de destino no servidor (sem barras ou caracteres especiais).');
  }

  const remoteByServer = {};
  const rawRemote = payload.remoteByServer || {};
  for (const serverName of servers) {
    const entry = rawRemote[serverName];
    const remotePath = String((entry && entry.remotePath) || '').trim();
    if (!remotePath) {
      throw new Error(`Informe o caminho remoto base para o servidor "${serverName}".`);
    }
    remoteByServer[serverName] = { remotePath };
  }

  const pm2ByServer = {};
  const rawPm2 = payload.pm2ByServer || {};
  for (const serverName of servers) {
    const pm2Item = rawPm2[serverName];
    if (!pm2Item || pm2Item.mode === 'none') continue;
    if (pm2Item.mode === 'existing') {
      const proc = String(pm2Item.process || '').trim();
      if (!proc || /\s/.test(proc)) {
        throw new Error(`Informe um nome de processo PM2 válido (sem espaços) para "${serverName}".`);
      }
      pm2ByServer[serverName] = { process: proc };
    } else if (pm2Item.mode === 'create') {
      const args = String(pm2Item.startArguments || '').trim();
      if (!args || /[\r\n]/.test(args)) {
        throw new Error(`Informe os argumentos de "pm2 start" em uma linha para "${serverName}".`);
      }
      pm2ByServer[serverName] = { startArguments: args };
    }
  }

  const backupEnabled = payload.backup && payload.backup.enabled !== false;
  const backupFolder = String((payload.backup && payload.backup.folder) || 'BKP').trim() || 'BKP';
  const manifestFile = String(payload.manifestFile || 'jw-deploys.json').trim() || 'jw-deploys.json';
  const identityName = String((payload.identity && payload.identity.name) || os.userInfo().username || 'dev').trim();

  const postDeployCommands = Array.isArray(payload.postDeployCommands)
    ? payload.postDeployCommands.map((cmd) => String(cmd || '').trim()).filter(Boolean)
    : [];
  const preDeployCommands = Array.isArray(payload.preDeployCommands)
    ? payload.preDeployCommands.map((cmd) => String(cmd || '').trim()).filter(Boolean)
    : [];

  const config = {
    deployPath,
    deployFolder,
    postDeployCommands,
    backup: {
      enabled: backupEnabled,
      folder: backupFolder,
      format: 'tar.gz',
    },
    manifestFile,
    identity: { name: identityName },
    servers,
    remoteByServer,
  };

  if (preDeployCommands.length > 0) {
    config.preDeployCommands = preDeployCommands;
  }
  if (Object.keys(pm2ByServer).length > 0) {
    config.pm2ByServer = pm2ByServer;
  }

  // Salva .jw atomicamente
  const configPath = path.join(rootPath, '.jw');
  const tmpConfigPath = `${configPath}.tmp`;
  fs.writeFileSync(tmpConfigPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpConfigPath, configPath);

  // Garante .jwignore sem sobrescrever customizações existentes
  const ignorePath = path.join(rootPath, '.jwignore');
  if (!fs.existsSync(ignorePath)) {
    fs.writeFileSync(ignorePath, DEFAULT_IGNORE, 'utf8');
  }

  // Garante .jwdata/state.json sem apagar histórico existente
  const dataDir = path.join(rootPath, '.jwdata');
  fs.mkdirSync(dataDir, { recursive: true });
  const statePath = path.join(dataDir, 'state.json');
  if (!fs.existsSync(statePath)) {
    fs.writeFileSync(statePath, `${JSON.stringify(DEFAULT_STATE, null, 2)}\n`, 'utf8');
  }

  return config;
}

function parseCliJsonOutput(rawOutput) {
  const text = String(rawOutput || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Tenta extrair a última linha JSON válida caso algum log tenha sido impresso antes
    const lines = text.split(/\r?\n/).reverse();
    for (const line of lines) {
      const trimmed = line.trim();
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try {
          return JSON.parse(trimmed);
        } catch {
          // continua
        }
      }
    }
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    }
    throw new Error(`Resposta inesperada da CLI: ${text}`);
  }
}

module.exports = {
  buildPm2StartCommand,
  deleteGlobalServer,
  detectWorkspaceMetadata,
  listGlobalServersForUi,
  loadGlobalConfigRaw,
  maskServerForUi,
  normalizeDeployPaths,
  parseCliJsonOutput,
  readExistingProjectConfig,
  sanitizeSlug,
  saveProjectConfig,
  upsertGlobalServer,
  validDeployFolder,
};
