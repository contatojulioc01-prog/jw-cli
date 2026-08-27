const vscode = require('vscode');
const { JwRunner } = require('./jw-runner');
const { JwTreeProvider } = require('./jw-tree');
const { readProjectState } = require('./project-state');

function activate(context) {
  const output = vscode.window.createOutputChannel('JW Deploy');
  const runner = new JwRunner(vscode, output);
  const root = () => {
    const folders = vscode.workspace.workspaceFolders;
    return folders && folders.length ? folders[0].uri.fsPath : null;
  };
  const tree = new JwTreeProvider(vscode, root);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'jw.refresh';
  status.show();

  function refresh() {
    const state = readProjectState(root());
    vscode.commands.executeCommand('setContext', 'jw.hasWorkspace', state.hasWorkspace);
    vscode.commands.executeCommand('setContext', 'jw.initialized', state.initialized);
    if (!state.hasWorkspace) {
      status.text = '$(rocket) JW: abra um projeto';
      status.tooltip = 'Abra uma pasta para usar o JW Deploy';
    } else if (!state.initialized) {
      status.text = '$(rocket) JW: não inicializado';
      status.tooltip = 'Clique para atualizar';
    } else {
      status.text = `$(rocket) JW: ${state.server}`;
      status.tooltip = `${state.pendingCommits} commit(s) pendente(s) · ${state.destination}`;
    }
    tree.refresh();
  }

  async function execute(args, title, successMessage) {
    try {
      const result = await runner.run(args, { title });
      const showOutput = vscode.workspace.getConfiguration('jw').get('showOutputOnSuccess', true);
      if (showOutput || result) output.show(true);
      if (successMessage) vscode.window.showInformationMessage(successMessage);
      refresh();
      return result;
    } catch (error) {
      output.show(true);
      vscode.window.showErrorMessage(`JW Deploy: ${error.message}`);
      return null;
    }
  }

  async function chooseDeployServer() {
    const state = readProjectState(root());
    if (!state.initialized || !state.servers || state.servers.length === 0) return undefined;
    return vscode.window.showQuickPick(state.servers, {
      title: 'Servidor de destino',
      placeHolder: 'Selecione para qual servidor deseja fazer o deploy',
      ignoreFocusOut: true,
    });
  }

  function terminalCommand(args, message) {
    try {
      runner.openTerminal(args);
      if (message) vscode.window.showInformationMessage(message);
    } catch (error) {
      vscode.window.showErrorMessage(`JW Deploy: ${error.message}`);
    }
  }

  const commands = {
    'jw.refresh': refresh,
    'jw.configureServers': () => terminalCommand(
      ['config'],
      'Conclua o cadastro no terminal. Depois, clique em Atualizar.',
    ),
    'jw.initializeProject': () => terminalCommand(
      ['init'],
      'Conclua a inicialização guiada no terminal.',
    ),
    'jw.status': () => execute(['status'], 'Verificando alterações...'),
    'jw.diff': () => execute(['diff'], 'Comparando arquivos...'),
    'jw.history': () => execute(['log'], 'Carregando histórico...'),
    'jw.testConnection': () => execute(
      ['config', 'test-connection'],
      'Testando conexão...',
      'Conexão validada com sucesso.',
    ),
    'jw.showProjectConfig': () => execute(
      ['config', 'project'],
      'Carregando configuração...',
    ),
    'jw.deployPreview': async () => {
      const server = await chooseDeployServer();
      if (server === undefined && readProjectState(root()).servers?.length) return;
      const args = ['push', '--dry-run'];
      if (server) args.push('--server', server);
      await execute(args, 'Simulando deploy...');
    },
    'jw.openTerminal': () => terminalCommand([]),
    'jw.commit': async () => {
      const message = await vscode.window.showInputBox({
        title: 'Criar commit JW',
        prompt: 'Descreva claramente o que será publicado',
        placeHolder: 'Ex.: Corrige validação do formulário',
        ignoreFocusOut: true,
        validateInput: (value) => value.trim() ? null : 'A mensagem é obrigatória.',
      });
      if (message === undefined) return;
      await execute(['commit', '-m', message.trim()], 'Criando commit...', 'Commit criado.');
    },
    'jw.deploy': async () => {
      const server = await chooseDeployServer();
      if (server === undefined && readProjectState(root()).servers?.length) return;
      const serverArgs = server ? ['--server', server] : [];
      const preview = await execute(
        ['push', '--dry-run', ...serverArgs],
        'Preparando simulação do deploy...',
      );
      if (preview === null) return;
      output.show(true);
      const confirmation = await vscode.window.showWarningMessage(
        `Revise a simulação no painel “JW Deploy”. Deseja publicar${server ? ` em ${server}` : ''} agora?`,
        { modal: true },
        'Executar deploy',
      );
      if (confirmation !== 'Executar deploy') return;
      await execute(
        ['push', ...serverArgs],
        `Executando deploy${server ? ` em ${server}` : ''}...`,
        'Deploy concluído com sucesso.',
      );
    },
    'jw.restore': async () => {
      const backup = await vscode.window.showInputBox({
        title: 'Restaurar backup',
        prompt: 'Informe o nome, caminho ou ID do deploy',
        placeHolder: 'backup_20260827_120000.tar.gz',
        ignoreFocusOut: true,
        validateInput: (value) => value.trim() ? null : 'Informe o backup.',
      });
      if (backup === undefined) return;
      const confirmation = await vscode.window.showWarningMessage(
        `Restaurar “${backup.trim()}” no servidor?`,
        { modal: true },
        'Restaurar',
      );
      if (confirmation === 'Restaurar') {
        await execute(['restore', backup.trim()], 'Restaurando backup...', 'Backup restaurado.');
      }
    },
    'jw.prune': async () => {
      const duration = await vscode.window.showInputBox({
        title: 'Limpar backups antigos',
        prompt: 'Remover backups mais antigos que esta duração',
        value: '90d',
        ignoreFocusOut: true,
        validateInput: (value) => /^\d+[hdw]$/.test(value.trim())
          ? null : 'Use horas, dias ou semanas. Exemplos: 24h, 90d ou 12w.',
      });
      if (duration === undefined) return;
      const preview = await execute(
        ['prune', '--older-than', duration.trim(), '--dry-run'],
        'Procurando backups antigos...',
      );
      if (preview === null) return;
      output.show(true);
      const confirmation = await vscode.window.showWarningMessage(
        'Revise a lista no painel “JW Deploy”. Deseja remover esses backups?',
        { modal: true },
        'Remover backups',
      );
      if (confirmation === 'Remover backups') {
        await execute(
          ['prune', '--older-than', duration.trim()],
          'Removendo backups...',
          'Limpeza concluída.',
        );
      }
    },
  };

  context.subscriptions.push(
    output,
    status,
    vscode.window.registerTreeDataProvider('jw.projectView', tree),
    ...Object.entries(commands).map(([id, handler]) => vscode.commands.registerCommand(id, handler)),
  );

  for (const pattern of ['**/.jw', '**/.jwdata/state.json']) {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    watcher.onDidCreate(refresh);
    watcher.onDidChange(refresh);
    watcher.onDidDelete(refresh);
    context.subscriptions.push(watcher);
  }
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(refresh));
  refresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
