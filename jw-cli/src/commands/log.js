const { Command } = require('commander');
const chalkModule = require('chalk');
const chalk = chalkModule.default || chalkModule;
const { logInfo, logWarn } = require('../lib/logger');
const { ensureInitialized, loadState } = require('../lib/project-state');

function changeCount(commit) {
  const changes = commit.changes || {};
  return (changes.added || []).length + (changes.modified || []).length + (changes.deleted || []).length;
}

async function runLog(options = {}) {
  const cwd = options.cwd || process.cwd();
  await ensureInitialized(cwd);
  const state = await loadState(cwd);
  const commits = [...state.commits].reverse();
  if (commits.length === 0) {
    logWarn('Nenhum commit registrado.');
    return [];
  }
  for (const commit of commits) {
    const count = changeCount(commit);
    const status = commit.pushed ? 'enviado' : 'pendente';
    const line = `${commit.id.slice(0, 8)} | ${commit.date} | ${status} | ${count} arquivo${count === 1 ? '' : 's'} | ${commit.message}`;
    console.log(commit.pushed ? chalk.green(line) : chalk.yellow(line));
  }
  logInfo(`Total: ${commits.length} commit${commits.length === 1 ? '' : 's'}`);
  return commits;
}

const command = new Command('log')
  .description('Exibe o histórico de commits')
  .action(() => runLog());

module.exports = command;
module.exports.changeCount = changeCount;
module.exports.runLog = runLog;
