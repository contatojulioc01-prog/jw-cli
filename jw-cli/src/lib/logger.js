const chalkModule = require('chalk');
const chalk = chalkModule.default || chalkModule;

function logSuccess(message) {
  console.log(chalk.green(message));
}

function logError(message) {
  console.error(chalk.red(message));
}

function logWarn(message) {
  console.warn(chalk.yellow(message));
}

function logInfo(message) {
  console.log(chalk.blue(message));
}

module.exports = {
  logSuccess,
  logError,
  logWarn,
  logInfo,
};
