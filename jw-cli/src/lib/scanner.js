const fs = require('fs/promises');
const path = require('path');
const { createHash } = require('crypto');
const ignore = require('ignore');
const { normalizeDeployPath } = require('./deploy-paths');

const ALWAYS_IGNORED = ['.jw', '.jwdata/', '.git/'];

function toPosixPath(filePath) {
  return filePath.split(path.sep).join('/');
}

async function loadIgnore(rootPath) {
  const matcher = ignore();
  try {
    matcher.add(await fs.readFile(path.join(rootPath, '.jwignore'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return matcher.add(ALWAYS_IGNORED);
}

async function filterIgnoredSnapshot(rootPath, snapshot = {}) {
  const matcher = await loadIgnore(rootPath);
  return Object.fromEntries(Object.entries(snapshot)
    .filter(([filePath]) => !matcher.ignores(toPosixPath(filePath))));
}

async function hashFile(filePath) {
  const contents = await fs.readFile(filePath);
  return createHash('sha256').update(contents).digest('hex');
}

async function scanProject(rootPath, deployPaths = ['.'], options = {}) {
  const root = path.resolve(rootPath);
  const matcher = await loadIgnore(root);
  const snapshot = {};
  const files = new Map();
  const roots = [...new Set(deployPaths.map(normalizeDeployPath))];

  if (roots.includes('.')) roots.splice(0, roots.length, '.');

  async function walk(relativeDirectory = '') {
    const absoluteDirectory = path.join(root, relativeDirectory);
    const entries = await fs.readdir(absoluteDirectory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const relativePath = path.join(relativeDirectory, entry.name);
      const normalizedPath = toPosixPath(relativePath);
      if (entry.isDirectory()) {
        if (!matcher.ignores(`${normalizedPath}/`)) await walk(relativePath);
      } else if (entry.isFile() && !matcher.ignores(normalizedPath)) {
        files.set(normalizedPath, path.join(root, relativePath));
      }
    }
  }

  for (const deployPath of roots) {
    const relativeRoot = deployPath === '.' ? '' : deployPath.split('/').join(path.sep);
    const absoluteRoot = path.resolve(root, relativeRoot);
    const relativeCheck = path.relative(root, absoluteRoot);
    if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) throw new Error(`deployPath inseguro: ${deployPath}`);
    try {
      const stats = await fs.stat(absoluteRoot);
      if (!stats.isDirectory()) throw new Error('não é uma pasta');
    } catch (error) {
      throw new Error(`deployPath não encontrado ou inválido: ${deployPath} (${error.message})`);
    }
    await walk(relativeRoot);
  }
  const entries = [...files.entries()];
  if (options.onStart) options.onStart(entries.length);
  for (let index = 0; index < entries.length; index += 1) {
    const [relativePath, absolutePath] = entries[index];
    snapshot[relativePath] = await hashFile(absolutePath);
    if (options.onProgress) {
      options.onProgress({ current: index + 1, total: entries.length, file: relativePath });
    }
  }
  return snapshot;
}

module.exports = { ALWAYS_IGNORED, filterIgnoredSnapshot, loadIgnore, scanProject, toPosixPath };
