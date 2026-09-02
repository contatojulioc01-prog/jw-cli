const { Command } = require('commander');
const { computeDiff, hasChanges } = require('../lib/diff');
const { filterSnapshot, getDeployPaths } = require('../lib/deploy-paths');
const { logError, logInfo, logSuccess, logWarn } = require('../lib/logger');
const { loadConfig } = require('../lib/project-config');
const { ensureInitialized, getLastSnapshot, loadState } = require('../lib/project-state');
const { filterIgnoredSnapshot, scanProject } = require('../lib/scanner');

function printDiff(diff) {
  if (!hasChanges(diff)) {
    logInfo('nada para commitar, diretório limpo');
    return;
  }
  logInfo('Alterações locais:');
  for (const filePath of diff.added) logSuccess(`  A  ${filePath}`);
  for (const filePath of diff.modified) logWarn(`  M  ${filePath}`);
  for (const filePath of diff.deleted) logError(`  D  ${filePath}`);
}

async function runStatus(options = {}) {
  const cwd = options.cwd || process.cwd();
  await ensureInitialized(cwd);
  const config = await loadConfig(cwd);
  const state = await loadState(cwd);
  const deployPaths = getDeployPaths(config);
  const snapshot = await scanProject(cwd, deployPaths);
  const previous = await filterIgnoredSnapshot(cwd, filterSnapshot(getLastSnapshot(state), deployPaths));
  const diff = computeDiff(previous, snapshot);
  printDiff(diff);
  return diff;
}

const command = new Command('status')
  .description('Exibe o estado dos arquivos locais')
  .action(() => runStatus());

module.exports = command;
module.exports.printDiff = printDiff;
module.exports.runStatus = runStatus;
