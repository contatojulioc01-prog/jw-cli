const fs = require('fs/promises');
const path = require('path');
const { findProjectRoot } = require('./project-config');

const DEFAULT_STATE = { lastCommit: null, commits: [] };

async function ensureInitialized(rootPath) {
  const targetDir = rootPath || process.cwd();
  const projectRoot = await findProjectRoot(targetDir);
  const dirToUse = projectRoot || targetDir;
  try {
    await fs.access(path.join(dirToUse, '.jw'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Projeto não inicializado. Execute `jw init` primeiro.');
    throw error;
  }
}

async function ensureDataDirectory(rootPath) {
  const targetDir = rootPath || process.cwd();
  const projectRoot = await findProjectRoot(targetDir);
  const dirToUse = projectRoot || targetDir;
  const dataDirectory = path.join(dirToUse, '.jwdata');
  await fs.mkdir(dataDirectory, { recursive: true });
  const statePath = path.join(dataDirectory, 'state.json');
  try {
    await fs.access(statePath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      await fs.writeFile(statePath, `${JSON.stringify(DEFAULT_STATE, null, 2)}\n`, 'utf8');
    } else {
      throw error;
    }
  }
  return dataDirectory;
}

async function loadState(rootPath) {
  const targetDir = rootPath || process.cwd();
  const projectRoot = await findProjectRoot(targetDir);
  const dirToUse = projectRoot || targetDir;
  try {
    const contents = await fs.readFile(path.join(dirToUse, '.jwdata', 'state.json'), 'utf8');
    const state = JSON.parse(contents);
    if (!Array.isArray(state.commits)) throw new Error('campo commits inválido');
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') {
      try {
        await fs.access(path.join(dirToUse, '.jw'));
        await ensureDataDirectory(dirToUse);
        return { lastCommit: null, commits: [] };
      } catch (innerError) {
        if (innerError.code !== 'ENOENT') throw innerError;
        throw new Error('Estado local ausente. Execute `jw init` novamente.');
      }
    }
    if (error instanceof SyntaxError) throw new Error('Estado local inválido em .jwdata/state.json.');
    throw error;
  }
}

function getLastSnapshot(state) {
  if (!state || !state.lastCommit) return {};
  const commit = Array.isArray(state.commits) && state.commits.find((item) => item.id === state.lastCommit);
  if (!commit) throw new Error('O último commit indicado no estado local não foi encontrado.');
  return commit.snapshot || {};
}

async function saveState(rootPath, state) {
  const targetDir = rootPath || process.cwd();
  const projectRoot = await findProjectRoot(targetDir);
  const dirToUse = projectRoot || targetDir;
  const dataDirectory = path.join(dirToUse, '.jwdata');
  await fs.mkdir(dataDirectory, { recursive: true });
  const statePath = path.join(dataDirectory, 'state.json');
  const temporaryPath = `${statePath}.tmp`;
  await fs.writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  await fs.rename(temporaryPath, statePath);
}

module.exports = { DEFAULT_STATE, ensureDataDirectory, ensureInitialized, getLastSnapshot, loadState, saveState };
