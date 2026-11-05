const chalkModule = require('chalk');
const chalk = chalkModule.default || chalkModule;

const MAX_TEXT_BYTES = 512 * 1024;
const MAX_CHANGED_LINES = 200;

function isBinary(contents) {
  return contents && contents.subarray(0, 8192).includes(0);
}

function lines(contents) {
  return contents.toString('utf8').replace(/\r\n/g, '\n').split('\n');
}

function renderLineDiff(oldContents, newContents, filePath) {
  const output = [`--- a/${filePath}`, `+++ b/${filePath}`];
  if ((oldContents && oldContents.length > MAX_TEXT_BYTES) || (newContents && newContents.length > MAX_TEXT_BYTES)) {
    return [...output, 'Arquivo de texto grande; diff de conteúdo omitido.'];
  }
  if (isBinary(oldContents) || isBinary(newContents)) return [...output, 'Arquivos binários diferem.'];
  const oldLines = oldContents ? lines(oldContents) : [];
  const newLines = newContents ? lines(newContents) : [];
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix
    && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]) suffix += 1;
  const contextStart = Math.max(0, prefix - 3);
  for (const line of oldLines.slice(contextStart, prefix)) output.push(`  ${line}`);
  const removed = oldLines.slice(prefix, oldLines.length - suffix);
  const added = newLines.slice(prefix, newLines.length - suffix);
  for (const line of removed.slice(0, MAX_CHANGED_LINES)) output.push(chalk.red(`- ${line}`));
  for (const line of added.slice(0, MAX_CHANGED_LINES)) output.push(chalk.green(`+ ${line}`));
  if (removed.length > MAX_CHANGED_LINES || added.length > MAX_CHANGED_LINES) output.push('... diff truncado ...');
  for (const line of newLines.slice(newLines.length - suffix, newLines.length - suffix + 3)) output.push(`  ${line}`);
  return output;
}

module.exports = { isBinary, renderLineDiff };
