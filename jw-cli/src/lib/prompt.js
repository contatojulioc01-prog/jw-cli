async function loadPrompt() {
  const inquirerModule = await import('inquirer');
  const inquirer = inquirerModule.default || inquirerModule;
  if (inquirer.prompt && inquirer.prompt.prompts && inquirer.prompt.prompts.select && !inquirer.prompt.prompts.list) {
    inquirer.registerPrompt('list', inquirer.prompt.prompts.select);
  }
  return inquirer.prompt.bind(inquirer);
}

async function loadInquirer() {
  const inquirerModule = await import('inquirer');
  const inquirer = inquirerModule.default || inquirerModule;
  if (inquirer.prompt && inquirer.prompt.prompts && inquirer.prompt.prompts.select && !inquirer.prompt.prompts.list) {
    inquirer.registerPrompt('list', inquirer.prompt.prompts.select);
  }
  return inquirer;
}

module.exports = {
  loadPrompt,
  loadInquirer,
};

