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

async function hashFile(filePath) {
  const contents = await fs.readFile(filePath);
  return createHash('sha256').update(contents).digest('hex');
}

async function scanProject(rootPath, deployPaths = ['.']) {
  const root = path.resolve(rootPath);
  const matcher = await loadIgnore(root);
  const snapshot = {};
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
      } else if (entry.isFile() && !matcher.ignores(normalize