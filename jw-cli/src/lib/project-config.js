const fs = require('fs/promises');
const path = require('path');

async function loadConfig(rootPath) {
  try {
    return JSON.parse(await fs.readFile(path.join(rootPath, '.jw'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Projeto não inicializado. Execute `jw init` primeiro.');
    if (error instanceof SyntaxError) throw new Error('Configuração inválida no arquivo .jw.');
    throw error;
  }
}

async function saveConfig(rootPath, config) {
  const configPath = path.join(rootPath, '.jw');
  const temporaryPath = `${configPath}.tmp`;
  await fs.writeFile(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  await fs.rename(temporaryPath, configPath);
}

module.exports = { loadConfig, saveConfig };
