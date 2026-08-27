const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { Command } = require('commander');
const { parseDeployPaths } = require('../lib/deploy-paths');
const { logSuccess, logWarn, logInfo } = require('../lib/logger');
const { testRemoteConnection } = require('../lib/remote-connection');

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

function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? true : 'Informe uma porta entre 1 e 65535.';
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

function validDeployFolder(value) {
  const folder = String(value || '').trim();
  return folder && folder !== '.' && folder !== '..' && !/[\\/:*?"<>|]/.test(folder)
    ? true
    : 'Informe apenas o nome da pasta remota, sem barras ou caracteres especiais.';
}

function buildPostDeployQuestions() {
  return [
    ...POST_DEPLOY_COMMANDS.map(({ name, command }) => ({
      type: 'list', name, message: `Executar "${command}" após o deploy?`,
      choices: YES_NO_CHOICES, default: false,
      when: (answers) => answers.protocol === 'ssh',
    })),
    {
      type: 'list', name: 'hasCustomPostDeployCommand',
      message: 'Deseja executar algum comando específico após o deploy?',
      choices: YES_NO_CHOICES, default: false,
      when: (answers) => answers.protocol === 'ssh',
    },
    {
      type: 'input', name: 'customPostDeployCommand', message: 'Comando específico:',
      validate: required, filter: (value) => String(value).trim(),
      when: (answers) => answers.protocol === 'ssh' && answers.hasCustomPostDeployCommand === true,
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

function buildQuestions() {
  return [
    { type: 'list', name: 'protocol', message: 'Protocolo de conexão:', choices: ['ssh', 'ftp'], default: 'ssh' },
    { type: 'input', name: 'host', message: 'Host remoto:', validate: required, filter: (value) => String(value).trim() },
    { type: 'input', name: 'port', message: 'Porta:', default: (answers) => (answers.protocol === 'ssh' ? 22 : 21), validate: validPort, filter: (value) => Number(value) },
    { type: 'input', name: 'user', message: 'Usuário:', validate: required, filter: (value) => String(value).trim() },
    {
      type: 'list', name: 'authType', message: 'Tipo de autenticação SSH:',
      choices: [{ name: 'Chave privada', value: 'key' }, { name: 'Senha', value: 'password' }],
      default: 'password', when: (answers) => answers.protocol === 'ssh',
    },
    {
      type: 'input', name: 'keyPath', message: 'Caminho da chave privada:', default: '~/.ssh/id_rsa',
      validate: required, filter: (value) => String(value).trim(),
      when: (answers) => answers.protocol === 'ssh' && answers.authType === 'key',
    },
    {
      type: 'password', name: 'password', message: 'Senha:', mask: '*', validate: required,
      when: (answers) => answers.protocol === 'ftp' || answers.authType === 'password',
    },
    { type: 'input', name: 'remotePath', message: 'Caminho remoto de publicação:', validate: required, filter: (value) => String(value).trim() },
    { type: 'list', name: 'os', message: 'Sistema operacional do servidor:', choices: ['linux', 'windows'], default: 'linux' },
    { type: 'input', name: 'backupFolder', message: 'Nome da pasta de backup:', default: 'BKP', validate: required, filter: (value) => String(value).trim() },
    { type: 'list', name: 'backupFormat', message: 'Formato do backup:', choices: ['zip', 'tar.gz'], default: 'tar.gz' },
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
    ...buildPostDeployQuestions(),
  ];
}

function buildConfig(answers) {
  const auth = answers.protocol === 'ssh' && answers.authType === 'key'
    ? { type: 'key', keyPath: answers.keyPath }
    : { type: 'password', password: answers.password };
  const config = {
    deployPath: parseDeployPaths(answers.deployPath === undefined ? ['.'] : answers.deployPath),
    deployFolder: answers.deployFolder || 'publish',
    postDeployCommands: selectedPostDeployCommands(answers),
    remote: {
      protocol: answers.protocol,
      host: answers.host,
      port: Number(answers.port),
      user: answers.user,
      auth,
      remotePath: answers.remotePath,
      os: answers.os,
    },
    backup: { folder: answers.backupFolder, format: answers.backupFormat },
    manifestFile: answers.manifestFile,
    identity: { name: answers.identityName || os.userInfo().username },
  };
  if (answers.protocol === 'ssh' && answers.pm2Process !== undefined) {
    config.pm2 = { process: answers.pm2Process };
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
    value: process.id,
  }));
  if (includeAdd) choices.push({ name: '+ Adicionar um novo processo PM2', value: ADD_PM2_PROCESS });
  return choices;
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
    const id = Number(pm2Process);
    return options.withMetadata ? { id, created: false } : id;
  }
  const id = await createPm2Process(client, prompt, previousProcesses);
  return options.withMetadata ? { id, created: true } : id;
}

async function createPm2Process(client, prompt, previousProcesses) {
  const answer = await prompt([{
    type: 'input', name: 'pm2StartArguments',
    message: 'Argumentos para pm2 start:',
    validate: validPm2StartArguments,
    filter: (value) => String(value).trim(),
  }]);
  await execPm2(client, 'pm2 start ' + answer.pm2StartArguments);
  return findCreatedPm2Process(client, prompt, previousProcesses);
}

async function findCreatedPm2Process(client, prompt, previousProcesses) {
  const currentProcesses = await readPm2Processes(client);
  const previousIds = new Set(previousProcesses.map((process) => process.id));
  const created = currentProcesses.filter((process) => !previousIds.has(process.id));
  if (created.length === 0) {
    throw new Error('O comando foi executado, mas o PM2 não informou um novo processo.');
  }
  if (created.length === 1) return created[0].id;
  const answer = await prompt([{
    type: 'list', name: 'createdPm2Process',
    message: 'Qual dos novos processos pertence a este projeto?',
    choices: pm2Choices(created, false),
  }]);
  return Number(answer.createdPm2Process);
}

async function loadPrompt() {
  const inquirerModule = await import('inquirer');
  return inquirerModule.default.prompt.bind(inquirerModule.default);
}

async function runInit(options = {}) {
  const cwd = options.cwd || process.cwd();
  const prompt = options.prompt || await loadPrompt();
  const connectionTester = options.connectionTester || testRemoteConnection;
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

  const answers = await prompt(buildQuestions());
  const config = buildConfig(answers);
  const dataDirectory = path.join(cwd, '.jwdata');
  await fs.mkdir(dataDirectory, { recursive: true });
  await Promise.all([
    fs.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8'),
    fs.writeFile(path.join(cwd, '.jwignore'), DEFAULT_IGNORE, 'utf8'),
    fs.writeFile(path.join(dataDirectory, 'state.json'), `${JSON.stringify(DEFAULT_STATE, null, 2)}\n`, 'utf8'),
  ]);

  logSuccess('Configuração local criada com sucesso.');
  logInfo('Testando conexão remota...');
  let connection;
  try {
    await connectionTester(config.remote);
    connection = { success: true };
    logSuccess('Conexão remota validada com sucesso.');
  } catch (error) {
    connection = { success: false, message: error.message };
    logWarn(`Não foi possível validar a conexão remota: ${error.message}`);
    logWarn('Os arquivos locais foram mantidos; revise a configuração e tente novamente.');
  }

  logInfo('Arquivos criados:');
  logInfo('  .jw');
  logInfo('  .jwignore');
  logInfo('  .jwdata/state.json');
  logSuccess('Próximo passo: jw commit');
  return { created: true, config, connection };
}

const command = new Command('init')
  .description('Inicializa a configuração de deploy')
  .action(() => runInit());

module.exports = command;
module.exports.runInit = runInit;
module.exports.buildConfig = buildConfig;
module.exports.buildQuestions = buildQuestions;
module.exports.DEFAULT_IGNORE = DEFAULT_IGNORE;
module.exports.DEFAULT_STATE = DEFAULT_STATE;
module.exports.POST_DEPLOY_COMMANDS = POST_DEPLOY_COMMANDS;
module.exports.buildPostDeployQuestions = buildPostDeployQuestions;
module.exports.selectedPostDeployCommands = selectedPostDeployCommands;
module.exports.validDeployFolder = validDeployFolder;
module.exports.validPm2Process = validPm2Process;
module.exports.validPm2StartArguments = validPm2StartArguments;
module.exports.ADD_PM2_PROCESS = ADD_PM2_PROCESS;
module.exports.createPm2Process = createPm2Process;
module.exports.execPm2 = execPm2;
module.exports.findCreatedPm2Process = findCreatedPm2Process;
module.exports.parsePm2Processes = parsePm2Processes;
module.exports.pm2Choices = pm2Choices;
module.exports.readPm2Processes = readPm2Processes;
module.exports.selectPm2Process = selectPm2Process;
