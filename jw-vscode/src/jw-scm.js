const fs = require('fs');
const path = require('path');

const STATUS = {
  A: { label: 'Adicionado', color: 'gitDecoration.addedResourceForeground' },
  M: { label: 'Modificado', color: 'gitDecoration.modifiedResourceForeground' },
  D: { label: 'Excluído', color: 'gitDecoration.deletedResourceForeground' },
};

function parseStatus(output) {
  const changes = [];
  for (const line of String(output || '').split(/\r?\n/)) {
    const match = line.match(/^\s*([AMD])\s{2,}(.+?)\s*$/);
    if (match) changes.push({ status: match[1], path: match[2].replace(/\\/g, '/') });
  }
  return changes.sort((left, right) => left.path.localeCompare(right.path, 'pt-BR'));
}

function lastSnapshot(rootPath) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(rootPath, '.jwdata', 'state.json'), 'utf8'));
    const commit = Array.isArray(state.commits)
      ? state.commits.find((item) => item.id === state.lastCommit)
      : null;
    return commit && commit.snapshot || {};
  } catch {
    return {};
  }
}

function textContents(buffer) {
  if (!buffer) return '';
  if (buffer.includes(0)) return 'Arquivo binário: visualização de conteúdo indisponível.\n';
  return buffer.toString('utf8');
}

class JwSnapshotProvider {
  constructor(getRoot) {
    this.getRoot = getRoot;
  }

  provideTextDocumentContent(uri) {
    const params = new URLSearchParams(uri.query);
    const hash = params.get('hash');
    if (!hash) return '';
    if (!/^[a-f0-9]{64}$/.test(hash)) return 'Snapshot JW inválido.\n';
    try {
      return textContents(fs.readFileSync(path.join(this.getRoot(), '.jwdata', 'objects', hash)));
    } catch {
      return 'Conteúdo anterior indisponível neste commit JW.\n';
    }
  }
}

class JwScm {
  constructor(vscode, runner, getRoot) {
    this.vscode = vscode;
    this.runner = runner;
    this.getRoot = getRoot;
    this.refreshVersion = 0;
    this.refreshTimer = null;
    this.sourceControl = vscode.scm.createSourceControl('jwDeploy', 'JW Deploy');
    this.sourceControl.inputBox.placeholder = 'Mensagem do commit JW (Ctrl+Enter para confirmar)';
    this.sourceControl.acceptInputCommand = {
      command: 'jw.scm.commit',
      title: 'Criar commit JW',
    };
    this.sourceControl.actionButton = {
      command: {
        command: 'jw.scm.commit',
        title: 'Commit',
        tooltip: 'Criar commit JW com a mensagem digitada',
      },
      secondaryCommands: [
        [
          {
            command: 'jw.scm.commitAndPush',
            title: 'Commit & Push',
            tooltip: 'Criar commit JW e executar deploy imediatamente',
          },
          {
            command: 'jw.scm.push',
            title: 'Push',
            tooltip: 'Executar deploy JW',
          },
        ],
      ],
      enabled: true,
      description: 'Commit JW',
    };
    this.sourceControl.quickDiffProvider = {
      label: 'Último commit JW',
      provideOriginalResource: (uri) => this.originalResource(uri),
    };
    this.group = this.sourceControl.createResourceGroup('changes', 'Alterações');
    this.group.hideWhenEmpty = false;
    this.snapshotProvider = new JwSnapshotProvider(getRoot);
  }

  subscriptions() {
    return [
      this.sourceControl,
      this.vscode.workspace.registerTextDocumentContentProvider('jw-snapshot', this.snapshotProvider),
    ];
  }

  message() {
    return this.sourceControl.inputBox.value.trim();
  }

  clearMessage() {
    this.sourceControl.inputBox.value = '';
  }

  scheduleRefresh(delay = 350) {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.refresh();
    }, delay);
  }

  async refresh(showError = false) {
    const rootPath = this.getRoot();
    if (!rootPath || !fs.existsSync(path.join(rootPath, '.jw'))) {
      this.group.resourceStates = [];
      this.sourceControl.count = 0;
      return [];
    }
    const version = ++this.refreshVersion;
    try {
      const output = await this.runner.capture(['status']);
      if (version !== this.refreshVersion) return [];
      const snapshot = lastSnapshot(rootPath);
      const changes = parseStatus(output).map((change) => ({
        ...change,
        oldHash: snapshot[change.path] || null,
      }));
      this.group.resourceStates = changes.map((change) => this.resourceState(change, rootPath));
      this.sourceControl.count = changes.length;
      return changes;
    } catch (error) {
      if (version !== this.refreshVersion) return [];
      this.group.resourceStates = [];
      this.sourceControl.count = 0;
      if (showError) this.vscode.window.showErrorMessage(`JW Deploy: ${error.message}`);
      return [];
    }
  }

  resourceState(change, rootPath) {
    const absolutePath = path.resolve(rootPath, ...change.path.split('/'));
    const metadata = STATUS[change.status];
    return {
      resourceUri: this.vscode.Uri.file(absolutePath),
      command: {
        command: 'jw.scm.openChange',
        title: 'Abrir alteração JW',
        arguments: [change],
      },
      decorations: {
        badge: change.status,
        tooltip: metadata.label,
        color: new this.vscode.ThemeColor(metadata.color),
        strikeThrough: change.status === 'D',
      },
      contextValue: `jwChange.${change.status}`,
    };
  }

  snapshotUri(change, empty = false) {
    return this.vscode.Uri.from({
      scheme: 'jw-snapshot',
      path: `/${change.path}`,
      query: empty || !change.oldHash ? '' : `hash=${change.oldHash}`,
    });
  }

  originalResource(uri) {
    const rootPath = this.getRoot();
    if (!rootPath || uri.scheme !== 'file') return undefined;
    const relativePath = path.relative(rootPath, uri.fsPath).replace(/\\/g, '/');
    if (!relativePath || relativePath.startsWith('../')) return undefined;
    const hash = lastSnapshot(rootPath)[relativePath];
    return hash ? this.snapshotUri({ path: relativePath, oldHash: hash }) : undefined;
  }

  async openChange(change) {
    const rootPath = this.getRoot();
    if (!rootPath || !change) return;
    const current = this.vscode.Uri.file(path.resolve(rootPath, ...change.path.split('/')));
    if (change.status === 'A') {
      await this.vscode.window.showTextDocument(current, { preview: true });
      return;
    }
    const previous = this.snapshotUri(change);
    const next = change.status === 'D' ? this.snapshotUri(change, true) : current;
    await this.vscode.commands.executeCommand(
      'vscode.diff',
      previous,
      next,
      `${path.basename(change.path)} (commit JW ↔ atual)`,
      { preview: true },
    );
  }
}

module.exports = { JwScm, JwSnapshotProvider, lastSnapshot, parseStatus, textContents };
