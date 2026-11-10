const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { Command } = require('commander');
const { parseDeployPaths } = require('../lib/deploy-paths');
const { logSuccess, logWarn, logInfo } = require('../lib/logger');
const { testRemoteConnection } = require('../lib/remote-connection');
const { getRemoteClient } = require('../lib/remote');
const { saveConfig } = require('../lib/project-config');
const { findServer, loadServerConfig } = require('../lib/server-config');

const DEFAULT_IGNORE = ['node_modules/', '.jw', '.jwdata/', '.env', '*.log', ''].join('\n');
const DEFAULT_STATE = { lastCommit: null, commits: [] };
const POST_DEPLOY_COMMANDS = [
  { name: 'postDeployNpmInstall', command: 'npm i' },
];
const YES_NO_CHOICES = [
  { name: 'S - Sim', value: true },
  { name: 'N - Não', value: false },
];
const ADD_PM2_PROCESS = '__add_pm2_process__';

function required(value) {
  return String(value || '').trim() ? true : 'Este campo é obrigatório.';
}

function validPm2Process(value) {
  return /^[A-Za-z0-9._:-]+$/.test(String(value || '').trim())
    ? true
    : 'Informe o ID ou nome do processo PM2 sem espaços.';
}

function validPm2StartArguments(value) {
  const command = String(value || '').trim();
  return command && !/[\r\n]/.test(command)
    ? true
    : 'Informe os argumentos do comando pm2 start em uma única linha.';
}

function pm2NameFromDll(dllPath) {
  return path.posix.basename(String(dllPath).replace(/\\/g, '/'), '.dll')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'dotnet-app';
}

function normalizePm2StartArguments(value, remoteOs = 'linux') {
  const command = String(value || '').trim();
  if (remoteOs !== 'linux' || /\s--\s/.test(command)) return command;
  const match = command.match(/^(?:dotnet\s+)?([^\s"']+\.dll)$/i);
  if (!match) return command;
  const dllPath = match[1];
  return `dotnet --name ${pm2NameFromDll(dllPath)} -- ${dllPath}`;
}

function validDeployFolder(value) {
  const folder = String(value || '').trim();
  return folder && folder !== '.' && folder !== '..' && !/[\\/:*?"<>|]/.test(folder)
    ? true
    : 'Informe apenas o nome da pasta remota, sem barras ou caracteres especiais.';
}

function buildPostDeployQuestions(protocol) {
  const isSsh = (answers) => (protocol || answers.protocol) === 'ssh';
  return [
    ...POST_DEPLOY_COMMANDS.map(({ name, command }) => ({
      type: 'list', name, message: `Executar "${command}" após o deploy?`,
      choices: YES_NO_CHOICES, default: false,
      when: isSsh,
    })),
    {
      type: 'list', name: 'hasCustomPostDeployCommand',
      message: 'Deseja executar algum comando específico após o deploy?',
      choices: YES_NO_CHOICES, default: false,
      when: isSsh,
    },
    {
      type: 'input', name: 'customPostDeployCommand', message: 'Comando específico:',
      validate: required, filter: (value) => String(value).trim(),
      when: (answers) => isSsh(answers) && answers.hasCustomPostDeployCommand === true,
    },
  ];
}

function selectedPostDeployCommands(answers) {
  const commands = POST_DEPLOY_COMMANDS
    .filter(({ name }) => answers[name] === true)
    .map(({ command }) => command);
  if (answers.hasCustomPostDeployCommand && String(answers.customPostDeployCommand || '').trim()) {
    commands.push(String(answers.customPostDeployCommand).trim());
  }
  return commands;
}

function buildRemotePathQuestions(servers) {
  return servers.map((server, index) => ({
    type: 'input',
    name: `remotePath_${index}`,
    message: `Caminho remoto de publicação em ${server.name}:`,
    validate: required,
    filter: (value) => String(value).trim(),
  }));
}

function buildQuestions(server = { protocol: 'ssh' }) {
  return [
    {
      type: 'list', name: 'backupEnabled',
      message: 'Deseja criar um ponto de backup antes de cada push?',
      choices: YES_NO_CHOICES, default: true,
    },
    {
      type: 'input', name: 'backupFolder', message: 'Pasta onde os backups serão salvos:',
      default: 'BKP', validate: required, filter: (value) => String(value).trim(),
      when: (answers) => answers.backupEnabled === true,
    },
    { type: 'input', name: 'manifestFile', message: 'Nome do arquivo de manifest:', default: 'jw-deploys.json', validate: required, filter: (value) => String(value).trim() },
    { type: 'input', name: 'identityName', message: 'Nome de quem fará os deploys:', default: os.userInfo().username, validate: required, filter: (value) => String(value).trim() },
    {
      type: 'input',
      name: 'deployPath',
      message: 'Pastas locais para deploy (separe por vírgula):',
      default: '.',
      filter: parseDeployPaths,
    },
    {
      type: 'input', name: 'deployFolder', message: 'Nome da pasta de destino no servidor:',
      default: 'publish', validate: validDeployFolder, filter: (value) => String(value).trim(),
    },
    ...buildPostDeployQuestions(server.protocol),
    {
      type: 'input',
      name: 'preDeployCommand',
      message: 'Comando local para executar antes do deploy (opcional, ex: npm run build):',
      default: '',
      filter: (value) => String(value || '').trim(),
    },
  ];
}

function buildConfig(answers, selectedServers, remotePaths = {}) {
  const serverList = Array.isArray(selectedServers)
    ? selectedServers : (selectedServers ? [selectedServers] : []);
  const selectedServer = serverList[0];
  let remote;
  if (selectedServer) {
    const { name, ...credentials } = selectedServer;
    remote = {
      ...credentials,
      remotePath: remotePaths[selectedServer.name] || answers.remotePath,
      os: selectedServer.os,
    };
  } else {
    const auth = answers.protocol === 'ssh' && answers.authType === 'key'
      ? { type: 'key', keyPath: answers.keyPath }
      : { type: 'password', password: answers.password };
    remote = {
      protocol: answers.protocol, host: answers.host, port: Number(answers.port),
      user: answers.user, auth, remotePath: answers.remotePath, os: answers.os,
    };
  }
  const backupEnabled = answers.backupEnabled !== false;
  const config = {
    deployPath: parseDeployPaths(answers.deployPath === undefined ? ['.'] : answers.deployPath),
    deployFolder: answers.deployFolder || 'publish',
    postDeployCommands: selectedPostDeployCommands(answers),
    remote,
    backup: {
      enabled: backupEnabled,
      folder: answers.backupFolder || 'BKP',
      format: 'tar.gz',
    },
    manifestFile: answers.manifestFile,
    identity: { name: answers.identityName || os.userInfo().username },
  };
  if (answers.preDeployCommand && String(answers.preDeployCommand).trim()) {
    config.preDeployCommands = [String(answers.preDeployCommand).trim()];
  }
  if (serverList.length > 0) config.servers = serverList.map((server) => server.name);
  if (serverList.length > 0) {
    config.remoteByServer = Object.fromEntries(serverList.map((server) => [
      server.name,
      { remotePath: remotePaths[server.name] || answers.remotePath },
    ]));
  }
  if (remote.protocol === 'ssh' && answers.pm2Process !== undefined) {
    config.pm2ByServer = { [selectedServer.name]: { process: answers.pm2Process } };
  }
  return config;
}

function parsePm2Processes(stdout) {
  let processes;
  try {
    processes = JSON.parse(String(stdout || '').trim());
  } catch {
    throw new Error('O PM2 retornou uma lista de processos inválida.');
  }
  if (!Array.isArray(processes)) throw new Error('O PM2 retornou uma lista de processos inválida.');
  return processes
    .filter((process) => Number.isInteger(process && process.pm_id))
    .map((process) => ({
      id: process.pm_id,
      name: String(process.name || '(sem nome)'),
      status: String(process.pm2_env && process.pm2_env.status || 'desconhecido'),
    }))
    .sort((left, right) => left.id - right.id);
}

async function execPm2(client, command) {
  const result = await client.execCommand(command);
  if (!result || result.code !== 0) {
    const details = result && String(result.stderr || result.stdout || '').trim();
    throw new Error(`Falha ao executar ${command}${details ? `: ${details}` : '.'}`);
  }
  return result;
}

async function readPm2Processes(client) {
  return parsePm2Processes((await execPm2(client, 'pm2 jlist')).stdout);
}

function pm2Choices(processes, includeAdd = true) {
  const choices = processes.map((process) => ({
    name: `${process.id} - ${process.name} [${process.status}]`,
    value: process.name,
  }));
  if (includeAdd) choices.push({ name: '+ Adicionar um novo processo PM2', value: ADD_PM2_PROCESS });
  return choices;
}

async function findPm2StartSuggestion(cwd, config) {
  const deployPaths = parseDeployPaths(config.deployPath || ['.']);
  const rootCandidates = [
    'ecosystem.config.js',
    'ecosystem.config.cjs',
    'dist/server.js',
    'dist/index.js',
    'dist/main.js',
    'dist/app.js',
    'build/server.js',
    'build/index.js',
    'build/app.js',
    'index.js',
    'server.js',
    'app.js',
    'main.js',
  ];

  for (const deployPath of deployPaths) {
    for (const candidate of rootCandidates) {
      const segments = deployPath === '.' ? [] : deployPath.split('/');
      const localPath = path.join(cwd, ...segments, candidate);
      try {
        const stats = await fs.stat(localPath);
        if (stats.isFile()) return candidate.replace(/\\/g, '/');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  // Tentar identificar ponto de entrada a partir do package.json se existir
  for (const deployPath of deployPaths) {
    const segments = deployPath === '.' ? [] : deployPath.split('/');
    const packageJsonPath = path.join(cwd, ...segments, 'package.json');
    try {
      const rawPkg = await fs.readFile(packageJsonPath, 'utf8');
      const pkg = JSON.parse(rawPkg);
      if (pkg.main && typeof pkg.main === 'string') {
        const mainFile = pkg.main.replace(/^\.\//, '');
        try {
          const stats = await fs.stat(path.join(cwd, ...segments, mainFile));
          if (stats.isFile()) return mainFile.replace(/\\/g, '/');
        } catch {}
      }
    } catch {}
  }

  // Varredura recursiva em subpastas comuns (dist, build, out, src, api, bin) até 3 níveis de profundidade
  const targetNames = new Set(['server.js', 'index.js', 'app.js', 'main.js']);
  const ignoredScanDirs = new Set(['node_modules', '.git', '.jwdata', '.vscode', '.idea']);

  async function scanForEntryFile(dirPath, relativeDir = '', depth = 0) {
    if (depth > 3) return null;
    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return null;
    }

    // Primeiro checa se há arquivos alvo no diretório corrente
    for (const entry of entries) {
      if (entry.isFile() && targetNames.has(entry.name)) {
        return path.posix.join(relativeDir.replace(/\\/g, '/'), entry.name);
      }
    }

    // Prioriza subpastas típicas de compilação como dist e build
    const dirs = entries.filter((e) => e.isDirectory() && !ignoredScanDirs.has(e.name));
    dirs.sort((a, b) => {
      const p1 = ['dist', 'build', 'out', 'bin'].includes(a.name) ? -1 : 1;
      const p2 = ['dist', 'build', 'out', 'bin'].includes(b.name) ? -1 : 1;
      return p1 - p2;
    });

    for (const subDir of dirs) {
      const found = await scanForEntryFile(
        path.join(dirPath, subDir.name),
        relativeDir ? `${relativeDir}/${subDir.name}` : subDir.name,
        depth + 1
      );
      if (found) return found;
    }
    return null;
  }

  for (const deployPath of deployPaths) {
    const segments = deployPath === '.' ? [] : deployPath.split('/');
    const rootDir = path.join(cwd, ...segments);
    const found = await scanForEntryFile(rootDir, '', 0);
    if (found) return found;
  }

  if (config.remote && config.remote.os === 'linux') {
    const applications = [];
    for (const deployPath of deployPaths) {
      const segments = deployPath === '.' ? [] : deployPath.split('/');
      const directory = path.join(cwd, ...segments);
      let entries;
      try {
        entries = await fs.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.runtimeconfig.json')) continue;
        const dllName = entry.name.slice(0, -'.runtimeconfig.json'.length) + '.dll';
        try {
          const stats = await fs.stat(path.join(directory, dllName));
          if (stats.isFile()) applications.push(dllName);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }
    const unique = [...new Set(applications)];
    if (unique.length === 1) return normalizePm2StartArguments(unique[0], 'linux');
  }
  return undefined;
}

async function selectPm2Process(client, prompt, options = {}) {
  const writeOutput = options.writeOutput || ((output) => console.log(output));
  const listResult = await execPm2(client, 'pm2 list');
  writeOutput(String(listResult.stdout || '').trimEnd());
  const previousProcesses = await readPm2Processes(client);
  const { pm2Process } = await prompt([{
    type: 'list', name: 'pm2Process',
    message: 'Qual processo PM2 este projeto deve executar?',
    choices: pm2Choices(previousProcesses),
  }]);
  if (pm2Process !== ADD_PM2_PROCESS) {
    const name = String(pm2Process);
    return options.withMetadata ? { name, created: false } : name;
  }
  const startArguments = await askPm2StartArguments(prompt, {
    default: options.startArgumentsDefault,
    remoteOs: options.remoteOs,
  });
  if (options.deferCreation) return { startArguments };
  const name = await createPm2Process(client, prompt, previousProcesses, startArguments);
  return options.withMetadata ? { name, created: true } : name;
}

async function askPm2StartArguments(prompt, options = {}) {
  const question = {
    type: 'input', name: 'pm2StartArguments',
    message: 'Argumentos para pm2 start:',
    validate: validPm2StartArguments,
    filter: (value) => normalizePm2StartArguments(value, options.remoteOs),
  };
  if (options.default) question.default = options.default;
  const answer = await prompt([question]);
  return normalizePm2StartArguments(answer.pm2StartArguments, options.remoteOs);
}

async function createPm2Process(client, prompt, previousProcesses, startArguments, options = {}) {
  const commandArguments = startArguments || await askPm2StartArguments(prompt);
  const startCommand = 'pm2 start ' + commandArguments;
  const remoteCommand = options.commandBuilder
    ? options.commandBuilder(startCommand)
    : startCommand;
  await execPm2(client, remoteCommand);
  return findCreatedPm2Process(client, prompt, previousProcesses);
}

async function findCreatedPm2Process(client, prompt, previousProcesses) {
  const currentProcesses = await readPm2Processes(client);
  const previousIds = new Set(previousProcesses.map((process) => process.id));
  const created = currentProcesses.filter((process) => !previousIds.has(process.id));
  if (created.length === 0) {
    throw new Error('O comando foi executado, mas o PM2 não informou um novo processo.');
  }
  if (created.length === 1) return created[0].name;
  const answer = await prompt([{
    type: 'list', name: 'createdPm2Process',
    message: 'Qual dos novos processos pertence a este projeto?',
    choices: pm2Choices(created, false),
  }]);
  return String(answer.createdPm2Process);
}

async function loadPrompt() {
  const inquirerModule = await import('inquirer');
  return inquirerModule.default.prompt.bind(inquirerModule.default);
}

async function runInit(options = {}) {
  const cwd = options.cwd || process.cwd();
  const prompt = options.prompt || await loadPrompt();
  const connectionTester = options.connectionTester || testRemoteConnection;
  const clientFactory = options.clientFactory || getRemoteClient;
  const configPath = path.join(cwd, '.jw');

  try {
    await fs.access(configPath);
    const { overwrite } = await prompt([{
      type: 'confirm', name: 'overwrite',
      message: 'Este projeto já está inicializado. Deseja sobrescrever a configuração?', default: false,
    }]);
    if (!overwrite) {
      logInfo('Inicialização cancelada. Os arquivos existentes foram preservados.');
      return { created: false, reason: 'cancelled' };
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const globalConfig = options.globalConfig
    || await loadServerConfig(options.serverConfig || {});
  if (globalConfig.servers.length === 0) {
    throw new Error('Nenhum servidor cadastrado. Execute jw config antes de jw init.');
  }
  const { serverNames } = await prompt([{
    type: 'checkbox', name: 'serverNames', message: 'Quais servidores este projeto poderá utilizar?',
    choices: globalConfig.servers.map((server) => ({
      name: `${server.name} (${server.host}:${server.port} · ${server.os || 'OS não definido'})`,
      value: server.name,
    })),
    validate: (values) => values.length > 0 ? true : 'Selecione pelo menos um servidor.',
  }]);
  const selectedServers = serverNames.map((serverName) => findServer(globalConfig, serverName));
  if (selectedServers.some((server) => !server)) {
    throw new Error('Um dos servidores selecionados não foi encontrado na configuração global.');
  }
  const missingOs = selectedServers.filter((server) => !server.os).map((server) => server.name);
  if (missingOs.length > 0) {
    throw new Error(`Servidor(es) sem sistema operacional: ${missingOs.join(', ')}. Execute jw config e edite esses servidores.`);
  }
  const remotePathAnswers = await prompt(buildRemotePathQuestions(selectedServers));
  const remotePaths = Object.fromEntries(selectedServers.map((server, index) => [
    server.name,
    remotePathAnswers[`remotePath_${index}`],
  ]));
  const answers = await prompt(buildQuestions({ protocol: 'ssh' }));
  const config = buildConfig(answers, selectedServers, remotePaths);
  const connections = [];
  config.pm2ByServer = {};
  for (const server of selectedServers) {
    const { name, ...credentials } = server;
    const serverConfig = {
      ...config,
      server: name,
      remote: { ...credentials, remotePath: remotePaths[server.name], os: server.os },
    };
    if (server.protocol !== 'ssh') {
      logInfo(`Testando conexão com ${server.name}...`);
      try {
        await connectionTester(serverConfig.remote);
        connections.push({ server: server.name, success: true });
        logSuccess(`Conexão com ${server.name} validada com sucesso.`);
      } catch (error) {
        connections.push({ server: server.name, success: false, message: error.message });
        logWarn(`Não foi possível validar ${server.name}: ${error.message}`);
      }
      continue;
    }
    let client;
    const startArgumentsDefault = await findPm2StartSuggestion(cwd, serverConfig);
    logInfo(`Conectando a ${server.name} para configurar o PM2...`);
    try {
      client = await clientFactory(serverConfig);
      const selection = await selectPm2Process(client, prompt, {
        writeOutput: options.writeOutput, deferCreation: true,
        startArgumentsDefault, remoteOs: server.os,
      });
      config.pm2ByServer[server.name] = typeof selection === 'string'
        ? { process: selection }
        : selection;
      connections.push({ server: server.name, success: true });
      if (config.pm2ByServer[server.name].process !== undefined) {
        logSuccess(`PM2 de ${server.name}: processo ${config.pm2ByServer[server.name].process}`);
      } else {
        logInfo(`PM2 de ${server.name}: novo processo será criado após o primeiro deploy.`);
      }
    } finally {
      if (client) await client.disconnect().catch(() => {});
    }
  }
  if (Object.keys(config.pm2ByServer).length === 0) delete config.pm2ByServer;
  const dataDirectory = path.join(cwd, '.jwdata');
  await fs.mkdir(dataDirectory, { recursive: true });
  await Promise.all([
    saveConfig(cwd, config),
    fs.writeFile(path.join(cwd, '.jwignore'), DEFAULT_IGNORE, 'utf8'),
    fs.writeFile(path.join(dataDirectory, 'state.json'), `${JSON.stringify(DEFAULT_STATE, null, 2)}\n`, 'utf8'),
  ]);

  logSuccess('Configuração local criada com sucesso.');
  logInfo('Arquivos criados:');
  logInfo('  .jw');
  logInfo('  .jwignore');
  logInfo('  .jwdata/state.json');
  logSuccess('Próximo passo: jw commit');
  return { created: true, config, connection: { servers: connections } };
}

const command = new Command('init')
  .description('Inicializa a configuração de deploy')
  .action(() => runInit());

module.exports = command;
module.exports.runInit = runInit;
module.exports.buildConfig = buildConfig;
module.exports.buildQuestions = buildQuestions;
module.exports.buildRemotePathQuestions = buildRemotePathQuestions;
module.exports.DEFAULT_IGNORE = DEFAULT_IGNORE;
module.exports.DEFAULT_STATE = DEFAULT_STATE;
module.exports.POST_DEPLOY_COMMANDS = POST_DEPLOY_COMMANDS;
module.exports.buildPostDeployQuestions = buildPostDeployQuestions;
module.exports.selectedPostDeployCommands = selectedPostDeployCommands;
module.exports.validDeployFolder = validDeployFolder;
module.exports.validPm2Process = validPm2Process;
module.exports.validPm2StartArguments = validPm2StartArguments;
module.exports.ADD_PM2_PROCESS = ADD_PM2_PROCESS;
module.exports.askPm2StartArguments = askPm2StartArguments;
module.exports.createPm2Process = createPm2Process;
module.exports.execPm2 = execPm2;
module.exports.findCreatedPm2Process = findCreatedPm2Process;
module.exports.findPm2StartSuggestion = findPm2StartSuggestion;
module.exports.normalizePm2StartArguments = normalizePm2StartArguments;
module.exports.pm2NameFromDll = pm2NameFromDll;
module.exports.parsePm2Processes = parsePm2Processes;
module.exports.pm2Choices = pm2Choices;
module.exports.readPm2Processes = readPm2Processes;
module.exports.selectPm2Process = selectPm2Process;
