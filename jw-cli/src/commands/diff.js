const fs = require('fs/promises');
const path = require('path');
const { Command } = require('commander');
const { renderLineDiff } = require('../lib/content-diff');
const { computeDiff, hasChanges } = require('../lib/diff');
const { filterSnapshot, getDeployPaths } = require('../lib/deploy-paths');
const { logInfo, logWarn } = require('../lib/logger');
const { readObject } = require('../lib/object-store');
const { loadConfig } = require('../lib/project-config');
const { ensureInitialized, getLastSnapshot, loadState } = require('../lib/project-state');
const { scanProject } = require('../lib/scanner');

async function runDiff(options = {}) {
  const cwd = options.cwd || process.cwd();
  await ensureInitialized(cwd);
  const config = await loadConfig(cwd);
  const state = await loadState(cwd);
  const deployPaths = getDeployPaths(config);
  const oldSnapshot = filterSnapshot(getLastSnapshot(state), deployPaths);
  const newSnapshot = await scanProject(cwd, deployPaths);
  const diff = computeDiff(oldSnapshot, newSnapshot);
  if (!hasChanges(diff)) {
    logInfo('nada para commitar, diretório limpo');
    return diff;
  }
  for (const filePath of [...diff.added, ...diff.modified, ...diff.deleted].sort()) {
    const oldContents = oldSnapshot[filePath] ? await readObject(cwd, oldSnapshot[filePath]) : null;
    const newContents = newSnapshot[filePath]
      ? await fs.readFile(path.resolve(cwd, ...filePath.split('/')))
      : null;
    if (oldSnapshot[filePath] && !oldContents) {
      logWarn(`Conteúdo anterior indisponível para ${filePath} (commit antigo).`);
      console.log(`--- a/${filePath}\n+++ b/${filePath}\nHashes: ${oldSnapshot[filePath]} -> ${newSnapshot[filePath] || '(removido)'}`);
      continue;
    }
    console.log(renderLineDiff(oldContents, newContents, filePath).join('\n'));
  }
  return diff;
}

const command = new Command('diff')
  .description('Mostra diferenças de conteúdo desde o último commit')
  .action(() => runDiff());

module.exports = command;
module.exports.runDiff = runDiff;
