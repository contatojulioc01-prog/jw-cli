const fs = require('fs');
const path = require('path');

const STATUS_TEXT = { A: 'Adicionado', M: 'Modificado', D: 'Excluído' };

function readCommitHistory(rootPath) {
  if (!rootPath) return [];
  try {
    const state = JSON.parse(fs.readFileSync(path.join(rootPath, '.jwdata', 'state.json'), 'utf8'));
    if (!Array.isArray(state.commits)) return [];
    return [...state.commits].reverse();
  } catch {
    return [];
  }
}

function changeCount(commit) {
  const changes = commit && commit.changes || {};
  return ['added', 'modified', 'deleted']
    .reduce((total, key) => total + (Array.isArray(changes[key]) ? changes[key].length : 0), 0);
}

function formatDate(value, locale = 'pt-BR') {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'data desconhecida';
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function wasPushed(commit) {
  return Boolean(commit && (commit.pushed || commit.pushedAt));
}

class JwGraphItem {
  constructor(vscode, commit) {
    const files = changeCount(commit);
    const shortId = String(commit.id || '').slice(0, 8) || 'sem hash';
    const pushed = wasPushed(commit);
    this.label = commit.message || 'Commit sem mensagem';
    this.description = `${shortId}  ${formatDate(commit.date)}  ${files} ${files === 1 ? 'arquivo' : 'arquivos'}`;
    this.tooltip = [
      this.label,
      `Commit: ${commit.id || 'não informado'}`,
      `Data: ${formatDate(commit.date)}`,
      `Status: ${pushed ? 'Publicado' : 'Pendente de deploy'}`,
      `Alterações: ${files}`,
    ].join('\n');
    this.iconPath = new vscode.ThemeIcon(
      'git-commit',
      new vscode.ThemeColor(pushed
        ? 'gitDecoration.untrackedResourceForeground'
        : 'gitDecoration.modifiedResourceForeground'),
    );
    this.commit = commit;
    this.collapsibleState = files ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None;
    this.contextValue = pushed ? 'jwCommit.pushed' : 'jwCommit.pending';
    this.command = {
      command: 'jw.graph.showCommit',
      title: 'Mostrar detalhes do commit JW',
      arguments: [commit],
    };
  }
}

class JwHistoryFileItem {
  constructor(vscode, filePath, status, rootPath) {
    this.path = filePath;
    this.status = status;
    this.label = path.basename(filePath);
    this.description = path.posix.dirname(filePath) === '.' ? '' : path.posix.dirname(filePath);
    this.tooltip = `${STATUS_TEXT[status] || status}: ${filePath}`;

    if (rootPath) {
      this.resourceUri = vscode.Uri.file(path.resolve(rootPath, ...filePath.split('/')));
    } else {
      this.resourceUri = vscode.Uri.file(filePath);
    }
    this.iconPath = vscode.ThemeIcon.File;
    this.collapsibleState = vscode.TreeItemCollapsibleState.None;
    this.contextValue = 'jwHistoryFile';
  }
}

class JwGraphMessageItem {
  constructor(vscode, label, description, icon) {
    this.label = label;
    this.description = description;
    this.tooltip = description || label;
    this.iconPath = new vscode.ThemeIcon(icon);
    this.collapsibleState = vscode.TreeItemCollapsibleState.None;
    this.contextValue = 'jwGraphMessage';
  }
}

class JwGraphProvider {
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
    if (element && element.commit) {
      const rootPath = this.getRoot();
      const changes = element.commit.changes || {};
      return [
        ...(changes.added || []).map((filePath) => new JwHistoryFileItem(this.vscode, filePath, 'A', rootPath)),
        ...(changes.modified || []).map((filePath) => new JwHistoryFileItem(this.vscode, filePath, 'M', rootPath)),
        ...(changes.deleted || []).map((filePath) => new JwHistoryFileItem(this.vscode, filePath, 'D', rootPath)),
      ];
    }
    if (element) return [];
    const rootPath = this.getRoot();
    if (!rootPath || !fs.existsSync(path.join(rootPath, '.jw'))) {
      return [new JwGraphMessageItem(
        this.vscode,
        'Projeto JW não inicializado',
        'Execute “JW Deploy: Inicializar projeto” para começar.',
        'info',
      )];
    }
    const commits = readCommitHistory(rootPath);
    if (!commits.length) {
      return [new JwGraphMessageItem(
        this.vscode,
        'Nenhum commit JW',
        'As revisões aparecerão aqui depois do primeiro commit.',
        'git-commit',
      )];
    }
    return commits.map((commit) => new JwGraphItem(this.vscode, commit));
  }
}

module.exports = {
  JwGraphItem,
  JwHistoryFileItem,
  JwGraphProvider,
  changeCount,
  formatDate,
  readCommitHistory,
  wasPushed,
};
