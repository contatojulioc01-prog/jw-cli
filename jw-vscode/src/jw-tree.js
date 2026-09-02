const { readProjectState } = require('./project-state');

class JwItem {
  constructor(vscode, label, options = {}) {
    this.label = label;
    this.description = options.description;
    this.tooltip = options.tooltip || [label, options.description].filter(Boolean).join(': ');
    this.iconPath = new vscode.ThemeIcon(options.icon || 'circle-outline');
    this.contextValue = options.contextValue || 'jwItem';
    this.collapsibleState = options.children
      ? vscode.TreeItemCollapsibleState.Expanded
      : vscode.TreeItemCollapsibleState.None;
    this.children = options.children;
    if (options.command) {
      this.command = {
        command: options.command,
        title: label,
      };
    }
  }
}

class JwTreeProvider {
  constructor(vscode, getRoot) {
    this.vscode = vscode;
    this.getRoot = getRoot;
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
  }

  refresh() {
    this.emitter.fire();
  }

  getTreeItem(element) {
    return element;
  }

  getChildren(element) {
    if (element && element.children) return element.children;
    if (element) return [];
    const state = readProjectState(this.getRoot());
    if (!state.hasWorkspace) {
      return [
        new JwItem(this.vscode, 'Nenhuma pasta aberta', {
          description: 'Abra um projeto para usar o JW Deploy',
          icon: 'folder',
        }),
        new JwItem(this.vscode, 'Configurar servidores globais', {
          icon: 'server',
          command: 'jw.configureServers',
        }),
        new JwItem(this.vscode, 'Abrir terminal JW', {
          icon: 'terminal',
          command: 'jw.openTerminal',
        }),
      ];
    }
    if (!state.initialized) {
      return [
        new JwItem(this.vscode, 'Projeto não inicializado', {
          description: 'Clique para inicializar',
          icon: 'info',
          command: 'jw.initializeProject',
        }),
        new JwItem(this.vscode, '1. Configurar servidores', {
          description: `${state.globalServers || 0} cadastrado(s)`,
          icon: 'server',
          command: 'jw.configureServers',
        }),
        new JwItem(this.vscode, '2. Inicializar projeto', {
          description: 'Criar .jw neste projeto',
          icon: 'settings-gear',
          command: 'jw.initializeProject',
        }),
        new JwItem(this.vscode, 'Abrir terminal JW', {
          icon: 'terminal',
          command: 'jw.openTerminal',
        }),
      ];
    }
    if (state.configError) {
      return [new JwItem(this.vscode, 'Configuração inválida', {
        description: state.configError,
        icon: 'error',
      })];
    }
    return [
      new JwItem(this.vscode, 'Projeto', {
        icon: 'folder',
        children: [
          new JwItem(this.vscode, 'Servidor', {
            description: state.server,
            icon: 'server',
            command: 'jw.showProjectConfig',
          }),
          new JwItem(this.vscode, 'Destino', {
            description: state.destination,
            icon: 'remote',
          }),
          new JwItem(this.vscode, 'Sistema operacional', {
            description: state.os,
            icon: 'device-desktop',
          }),
          new JwItem(this.vscode, 'PM2', {
            description: state.pm2,
            icon: 'pulse',
          }),
          new JwItem(this.vscode, 'Backup', {
            description: state.backup,
            icon: state.backup === 'Desativado' ? 'circle-slash' : 'archive',
            command: 'jw.showProjectConfig',
          }),
          new JwItem(this.vscode, 'Commits pendentes', {
            description: String(state.pendingCommits),
            icon: state.pendingCommits ? 'cloud-upload' : 'pass-filled',
            command: 'jw.history',
          }),
        ],
      }),
      new JwItem(this.vscode, 'Fluxo principal', {
        icon: 'rocket',
        children: [
          new JwItem(this.vscode, '1. Ver alterações', {
            icon: 'list-unordered',
            command: 'jw.status',
          }),
          new JwItem(this.vscode, '2. Comparar alterações', {
            icon: 'diff',
            command: 'jw.diff',
          }),
          new JwItem(this.vscode, '3. Criar commit', {
            icon: 'check',
            command: 'jw.commit',
          }),
          new JwItem(this.vscode, '4. Simular deploy', {
            icon: 'preview',
            command: 'jw.deployPreview',
          }),
          new JwItem(this.vscode, '5. Executar deploy', {
            icon: 'cloud-upload',
            command: 'jw.deploy',
          }),
        ],
      }),
      new JwItem(this.vscode, 'Ferramentas', {
        icon: 'tools',
        children: [
          new JwItem(this.vscode, 'Testar conexão', {
            icon: 'plug',
            command: 'jw.testConnection',
          }),
          new JwItem(this.vscode, 'Histórico de commits', {
            icon: 'history',
            command: 'jw.history',
          }),
          new JwItem(this.vscode, 'Configurar servidores', {
            icon: 'server',
            command: 'jw.configureServers',
          }),
          new JwItem(this.vscode, 'Reconfigurar projeto', {
            icon: 'settings-gear',
            command: 'jw.initializeProject',
          }),
          new JwItem(this.vscode, 'Restaurar backup', {
            icon: 'history',
            command: 'jw.restore',
          }),
          new JwItem(this.vscode, 'Limpar backups', {
            icon: 'trash',
            command: 'jw.prune',
          }),
        ],
      }),
    ];
  }
}

module.exports = { JwItem, JwTreeProvider };
