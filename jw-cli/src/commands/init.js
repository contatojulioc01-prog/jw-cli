const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { Command } = require('commander');
const { parseDeployPaths } = require('../lib/deploy-paths');
const { logSuccess, logWarn, logInfo } = require('../lib/logger');
const { testRemoteConnection } = require('../lib/remote-connection');

const DEFAULT_IGNORE = ['node_modules/', '.jw', '.jwdata/', '.env', '*.log', ''].join('\n');
const DEFAULT_STATE = { lastCommit: null, commits: [] };

function required(value) {
  return String(value || '').trim() ? true : 'Este campo é obrigatório.';
}

function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? true : 'Informe uma porta entre 1 e 65535.';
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
    { type: 'list', name: 'backupFormat', message: 'Formato do backup:', choices: ['zip', 'tar.gz'], default: 'zip' },
    { type: 'input', name: 'manifestFile', message: 'Nome do arquivo de manifest:', default: 'jw-deploys.json', validate: required, filter: (value) => String(value).trim() },
    { type: 'input', name: 'identityName', message: 'Nome de quem fará os deploys:', default: os.userInfo().username, validate: required, filter: (value) => String(value).trim() },
    {
      type: 'input',
      name: 'deployPath',
      message: 'Pastas locais para deploy (separe por vírgula):',
      default: '.',
      filter: parseDeployPaths,
    },
  ];
}

function buildConfig(answers) {
  const auth = answers.protocol === 'ssh' && answers.authType === 'key'
    ? { type: 'key', keyPath: answers.keyPath }
    : { type: 'password', password: answers.password };
  return {
    deployPath: parseDeployPaths(answers.deployPath === undefined ? ['.'] : answers.deployPath),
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

  const config = buildConfig(await prompt(buildQuestions()));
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
