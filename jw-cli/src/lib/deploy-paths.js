const path = require('path');

function normalizeDeployPath(value) {
  const normalized = String(value).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!normalized || normalized === '.') return '.';
  if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(normalized)
    || normalized.split('/').some((part) => part === '..' || part === '.' || part === '')) {
    throw new Error(`deployPath inválido: ${value}. Use caminhos relativos à raiz do projeto.`);
  }
  return normalized;
}

function getDeployPaths(config) {
  if (config.deployPath === undefined) return ['.'];
  if (!Array.isArray(config.deployPath) || config.deployPath.length === 0) {
    throw new Error('deployPath deve ser uma lista não vazia de pastas relativas à raiz do projeto.');
  }
  const normalized = [...new Set(config.deployPath.map(normalizeDeployPath))];
  return normalized.includes('.') ? ['.'] : normalized;
}

function isInDeployPaths(filePath, deployPaths) {
  const normalizedFile = String(filePath).replace(/\\/g, '/').replace(/^\.\//, '');
  return deployPaths.includes('.') || deployPaths.some((deployPath) => (
    normalizedFile === deployPath || normalizedFile.startsWith(`${deployPath}/`)
  ));
}

function filterSnapshot(snapshot, deployPaths) {
  return Object.fromEntries(Object.entries(snapshot || {}).filter(([filePath]) => isInDeployPaths(filePath, deployPaths)));
}

function parseDeployPaths(value) {
  const values = Array.isArray(value) ? value : String(value).split(',');
  const paths = values.map((item) => String(item).trim()).filter(Boolean);
  if (paths.length === 0) return ['.'];
  const normalized = [...new Set(paths.map(normalizeDeployPath))];
  return normalized.includes('.') ? ['.'] : normalized;
}

module.exports = { filterSnapshot, getDeployPaths, isInDeployPaths, normalizeDeployPath, parseDeployPaths };
