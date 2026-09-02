const { randomUUID } = require('crypto');
const { Command } = require('commander');
const { computeDiff, hasChanges } = require('../lib/diff');
const { filterSnapshot, getDeployPaths } = require('../lib/deploy-paths');
const { logInfo, logSuccess, logWarn } = require('../lib/logger');
const { storeSnapshotObjects } = require('../lib/object-store');
const { loadConfig } = require('../lib/project-config');
const { ensureInitialized, getLastSnapshot, loadState, saveState } = require('../lib/project-state');
const { ProgressBar } = require('../lib/progress-bar');
const { filterIgnoredSnapshot, scanProject } = require('../lib/scanner');

function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

async function runCommit(message, options = {}) {
  if (!message || !message.trim()) throw new Error('A mensagem é obrigatória. Use: jw commit -m mensagem');

  const cwd = options.cwd || process.cwd();
  await ensureInitialized(cwd);
  const config = await loadConfig(cwd);
  const state = await loadState(cwd);
  const deployPaths = getDeployPaths(config);
  const progress = options.progress || new ProgressBar('Commit');
  let snapshot;
  try {
    snapshot = await scanProject(cwd, deployPaths, {
      onStart: (total) => progress.start(total),
      onProgress: ({ current }) => progress.update(current),
    });
    progress.finish();
  } catch (error) {
    progress.stop();
    throw error;
  }
  const changes = computeDiff(filterSnapshot(getLastSnapshot(state), deployPaths), snapshot);

  if (!hasChanges(changes)) {
    logWarn('nada para commitar, diretório limpo');
    return null;
  }

  await storeSnapshotObjects(cwd, snapshot);

  const commit = {
    id: options.uuid ? options.uuid() : randomUUID(),
    date: options.now ? options.now() : new Date().toISOString(),
    message: message.trim(),
    changes,
    snapshot,
    pushed: false,
    pushedTo: [],
  };
  state.commits.push(commit);
  state.lastCommit = commit.id;
  await saveState(cwd, state);

  logSuccess(`[${commit.id.slice(0, 8)}] ${commit.message}`);
  logInfo([
    plural(changes.added.length, 'arquivo adicionado', 'arquivos adicionados'),
    plural(changes.modified.length, 'arquivo modificado', 'arquivos modificados'),
    plural(changes.deleted.length, 'arquivo removido', 'arquivos removidos'),
  ].join(', '));
  return commit;
}

const command = new Command('commit')
  .description('Registra as alterações para deploy')
  .option('-m, --message <message>', 'mensagem do commit')
  .action((commandOptions) => runCommit(commandOptions.message));

module.exports = command;
module.exports.runCommit = runCommit;
