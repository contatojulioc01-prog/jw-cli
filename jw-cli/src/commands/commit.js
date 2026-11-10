const { randomUUID } = require('crypto');
const { Command } = require('commander');
const { computeDiff, hasChanges } = require('../lib/diff');
const { filterSnapshot, getDeployPaths } = require('../lib/deploy-paths');
const { logInfo, logSuccess, logWarn } = require('../lib/logger');
const { storeSnapshotObjects } = require('../lib/object-store');
const { loadConfig } = require('../lib/project-config');
const { ensureDataDirectory, ensureInitialized, getLastSnapshot, loadState, saveState } = require('../lib/project-state');
const { ProgressBar } = require('../lib/progress-bar');
const { filterIgnoredSnapshot, scanProject } = require('../lib/scanner');

const DEFAULT_COMMIT_MESSAGE = 'Commit sem mensagem';

function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

async function runCommit(message, options = {}) {
  const commitMessage = typeof message === 'string' && message.trim()
    ? message.trim()
    : (options.recommit ? 'Recommit de todos os arquivos' : DEFAULT_COMMIT_MESSAGE);

  const cwd = options.cwd || process.cwd();
  await ensureInitialized(cwd);
  await ensureDataDirectory(cwd);
  const config = await loadConfig(cwd, { serverConfig: options.serverConfig });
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
  const isRecommit = Boolean(options.recommit);
  let changes = computeDiff(filterSnapshot(getLastSnapshot(state), deployPaths), snapshot);

  // Se options.recommit estiver explícito OU se não houver alterações (diretório limpo),
  // faz o commit de todos os arquivos existentes nos deployPaths
  const totalSnapshotFiles = Object.keys(snapshot).length;
  if ((isRecommit || !hasChanges(changes)) && totalSnapshotFiles > 0) {
    logInfo(isRecommit
      ? 'Executando recommit forçado de todos os arquivos do deployPath...'
      : 'Nenhuma alteração pendente detectada; executando recommit completo dos arquivos do deployPath...');
    changes = {
      added: Object.keys(snapshot).sort(),
      modified: [],
      deleted: [],
    };
  } else if (!hasChanges(changes)) {
    logWarn('nada para commitar, diretório limpo');
    return null;
  }

  await storeSnapshotObjects(cwd, snapshot);

  const commit = {
    id: options.uuid ? options.uuid() : randomUUID(),
    date: options.now ? options.now() : new Date().toISOString(),
    message: commitMessage,
    changes,
    snapshot,
    pushed: false,
    pushedTo: [],
    recommit: isRecommit || (!hasChanges(computeDiff(filterSnapshot(getLastSnapshot(state), deployPaths), snapshot))),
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
  .description('Registra as alterações dos arquivos locais para deploy (ou recommit se o diretório estiver limpo)')
  .option('-m, --message <message>', 'mensagem descritiva do commit')
  .option('-r, --recommit', 'força o recommit de todos os arquivos do deployPath')
  .addHelpText('after', `
Detalhes e Comportamento:
  - Se houver arquivos modificados, adicionados ou excluídos, registra o delta incremental.
  - Se for passado "-r" ou "--recommit", regrava todos os arquivos do deployPath como novo commit.
  - Se executado sem alterações locais (diretório limpo), realiza o recommit automático de tudo na pasta path.

Exemplos:
  $ jw commit -m "feat: novos endpoints de autenticação"
  $ jw commit -r
  $ jw commit -r -m "recommit geral dos binários de build"
`);

command.action((commandOptions) => runCommit(commandOptions.message, {
  recommit: commandOptions.recommit,
}));

module.exports = command;
module.exports.runCommit = runCommit;
