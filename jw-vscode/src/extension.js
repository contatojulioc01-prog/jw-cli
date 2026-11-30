const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { JwRunner } = require('./jw-runner');
const { JwGraphProvider, changeCount, formatDate, wasPushed } = require('./jw-graph');
const { JwPanelProvider } = require('./jw-panel');
const { JwSetupStudioPanel } = require('./jw-setup-panel');
const { readProjectState } = require('./project-state');

function activate(context) {
  const output = vscode.window.createOutputChannel('JW Deploy');
  const runner = new JwRunner(vscode, output);
  const root = () => {
    if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document) {
      const folder = vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri);
      if (folder && folder.uri) return folder.uri.fsPath;
    }
    const folders = vscode.workspace.workspaceFolders;
    if (folders && folders.length) {
      const initialized = folders.find((folder) => fs.existsSync(path.join(folder.uri.fsPath, '.jw')));
      return (initialized || folders[0]).uri.fsPath;
    }
    if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document) {
      const docPath = vscode.window.activeTextEditor.document.uri.fsPath;
      if (docPath && typeof docPath === 'string') {
        let current = path.dirname(docPath);
        while (current && current !== path.dirname(current)) {
          if (fs.existsSync(path.join(current, '.jw')) || fs.existsSync(path.join(current, '.jwdata'))) {
            return current;
          }
          current = path.dirname(current);
        }
        return path.dirname(docPath);
      }
    }
    return null;
  };
  const graph = new JwGraphProvider(vscode, root);
  const panel = new JwPanelProvider(vscode, runner, root);
  const setupStudio = new JwSetupStudioPanel(vscode, runner, root, () => refresh());
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'workbench.view.extension.jw';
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
      const activeServer = panel.activeServer || (state.servers && state.servers[0]) || state.server;
      const count = (state.pendingByServer && state.pendingByServer[activeServer] !== undefined)
        ? state.pendingByServer[activeServer]
        : state.pendingCommits;
      status.text = `$(rocket) JW: ${activeServer} (${count})`;
      status.tooltip = `${count} commit(s) pendente(s) em ${activeServer} · ${state.destination}`;
    }
    graph.refresh();
    void panel.refresh();
  }

  async function execute(args, title, successMessage) {
    try {
      panel.post({ type: 'deployStarted', title, server: panel.activeServer });
      const result = await runner.run(args, {
        title,
        onLine: (line) => panel.handleDeployLogLine(line),
      });
      panel.post({ type: 'deployFinished', success: true });
      const showOutput = vscode.workspace.getConfiguration('jw').get('showOutputOnSuccess', true);
      if (showOutput || result) output.show(true);
      if (successMessage) vscode.window.showInformationMessage(successMessage);
      refresh();
      return result;
    } catch (error) {
      panel.post({ type: 'deployFinished', success: false, error: error.message });
      output.show(true);
      vscode.window.showErrorMessage(`JW Deploy: ${error.message}`);
      return null;
    }
  }

  async function chooseDeployServer() {
    if (panel && panel.activeServer) return panel.activeServer;
    const state = readProjectState(root());
    if (!state.initialized || !state.servers || state.servers.length === 0) return undefined;
    return state.servers[0];
  }

  function terminalCommand(args, message) {
    try {
      runner.openTerminal(args);
      if (message) vscode.window.showInformationMessage(message);
    } catch (error) {
      vscode.window.showErrorMessage(`JW Deploy: ${error.message}`);
    }
  }

  async function createCommit(message, extraArgs = []) {
    const args = ['commit'];
    if (message && message.trim()) {
      args.push('-m', message.trim());
    }
    if (Array.isArray(extraArgs)) {
      args.push(...extraArgs);
    }
    const result = await execute(args, 'Criando commit...', 'Commit criado.');
    if (result !== null) panel.clearMessage();
    return result;
  }

  const commands = {
    'jw.refresh': refresh,
    'jw.openSetupStudio': (tab) => setupStudio.open(tab === 'servers' ? 'servers' : 'project'),
    'jw.configureServers': () => setupStudio.open('servers'),
    'jw.initializeProject': () => setupStudio.open('project'),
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
    'jw.scm.refresh': () => panel.refresh(),
    'jw.scm.openChange': (change) => panel.openChange(change),
    'jw.scm.commit': async () => {
      const message = panel.message();
      await createCommit(message);
    },
    'jw.scm.commitAndPush': async () => {
      const message = panel.message();
      const commitResult = await createCommit(message);
      if (commitResult !== null) {
        await vscode.commands.executeCommand('jw.deploy');
      }
    },
    'jw.scm.recommit': async () => {
      const message = panel.message();
      await createCommit(message, ['-r']);
    },
    'jw.scm.push': () => vscode.commands.executeCommand('jw.deploy'),
    'jw.panel.commit': (mode) => {
      if (mode === 'commitDeploy') {
        return vscode.commands.executeCommand('jw.scm.commitAndPush');
      }
      if (mode === 'recommit') {
        return vscode.commands.executeCommand('jw.scm.recommit');
      }
      return vscode.commands.executeCommand('jw.scm.commit');
    },
    'jw.ignoreFile': (item) => panel.ignore(item && item.path || item, false),
    'jw.ignoreFolder': (item) => panel.ignore(item && item.path || item, true),
    'jw.openIgnore': () => panel.openIgnore(),
    'jw.graph.refresh': refresh,
    'jw.graph.showCommit': (commit) => {
      if (!commit) return;
      const files = changeCount(commit);
      const statusText = wasPushed(commit) ? 'Publicado' : 'Pendente de deploy';
      const detail = `${String(commit.id || '').slice(0, 8)} · ${formatDate(commit.date)} · ${files} ${files === 1 ? 'arquivo' : 'arquivos'} · ${statusText}`;
      vscode.window.showInformationMessage(commit.message || 'Commit JW', {
        modal: true,
        detail,
      });
    },
    'jw.commit': async () => {
      const message = await vscode.window.showInputBox({
        title: 'Criar commit JW',
        prompt: 'Descreva claramente o que será publicado',
        placeHolder: 'Ex.: Corrige validação do formulário',
        ignoreFocusOut: true,
        validateInput: (value) => value.trim() ? null : 'A mensagem é obrigatória.',
      });
      if (message === undefined) return;
      await createCommit(message);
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
    'jw.serverChanged': (server) => {
      if (server) panel.activeServer = server;
      refresh();
    },
    'jw.rollback': async () => {
      const server = await chooseDeployServer();
      const serverArgs = server ? ['--server', server] : [];
      const confirmation = await vscode.window.showWarningMessage(
        `Deseja reverter (rollback) o último deploy no servidor ${server || 'padrão'}? Um backup de segurança será criado antes da restauração.`,
        { modal: true },
        'Executar Rollback',
      );
      if (confirmation !== 'Executar Rollback') return;
      await execute(['rollback', ...serverArgs], `Revertendo deploy em ${server}...`, 'Rollback concluído com sucesso.');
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
    'jw.ports': async () => {
      const server = await chooseDeployServer();
      const serverArgs = server ? ['--server', server] : [];
      await execute(['port', ...serverArgs], `Consultando portas no servidor ${server || 'padrão'}...`);
    },
    'jw.openFirewallPort': async () => {
      const server = await chooseDeployServer();
      const portInput = await vscode.window.showInputBox({
        title: 'Abrir porta no firewall',
        prompt: `Informe o número da porta TCP para liberar no firewall de ${server || 'servidor'}`,
        placeHolder: 'Ex.: 5000',
        ignoreFocusOut: true,
        validateInput: (value) => {
          const num = parseInt(value.trim(), 10);
          return (Number.isInteger(num) && num >= 1 && num <= 65535) ? null : 'A porta deve ser um número entre 1 e 65535.';
        },
      });
      if (portInput === undefined) return;
      const port = portInput.trim();
      const serverArgs = server ? ['--server', server] : [];
      await execute(['port', ...serverArgs, '--open', port], `Liberando porta ${port} no firewall...`, `Porta ${port} liberada com sucesso.`);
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
    setupStudio,
    vscode.window.registerWebviewViewProvider('jw.changesView', panel),
    vscode.window.registerTreeDataProvider('jw.graphView', graph),
    ...Object.entries(commands).map(([id, handler]) => vscode.commands.registerCommand(id, handler)),
    ...panel.subscriptions(),
  );

  for (const pattern of ['**/.jw', '**/.jwdata/state.json']) {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    watcher.onDidCreate(refresh);
    watcher.onDidChange(refresh);
    watcher.onDidDelete(refresh);
    context.subscriptions.push(watcher);
  }
  if (panel) {
    const workspaceWatcher = vscode.workspace.createFileSystemWatcher('**/*');
    workspaceWatcher.onDidCreate(() => panel.scheduleRefresh());
    workspaceWatcher.onDidChange(() => panel.scheduleRefresh());
    workspaceWatcher.onDidDelete(() => panel.scheduleRefresh());
    context.subscriptions.push(workspaceWatcher);
  }
  if (panel && vscode.workspace.onDidSaveTextDocument) {
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(() => panel.scheduleRefresh()));
  }
  if (panel && vscode.workspace.onDidCreateFiles) {
    context.subscriptions.push(vscode.workspace.onDidCreateFiles(() => panel.scheduleRefresh()));
  }
  if (panel && vscode.workspace.onDidDeleteFiles) {
    context.subscriptions.push(vscode.workspace.onDidDeleteFiles(() => panel.scheduleRefresh()));
  }
  if (panel && vscode.workspace.onDidRenameFiles) {
    context.subscriptions.push(vscode.workspace.onDidRenameFiles(() => panel.scheduleRefresh()));
  }
  if (vscode.window.onDidChangeActiveTextEditor) {
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(refresh));
  }
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(refresh));
  refresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
