const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { JwSnapshotProvider, lastSnapshot, parseStatus } = require('./jw-scm');
const { SVG_ICONS, uiIcon } = require('./jw-icons');
const { readProjectState } = require('./project-state');

const STATUS_LABEL = { A: 'Adicionado', M: 'Modificado', D: 'Excluído', U: 'Não rastreado', R: 'Renomeado' };

function normalizeItemPath(value) {
  const normalized = String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.includes('\n') || normalized.includes('\r') || normalized.startsWith('../')) {
    throw new Error('Caminho inválido para o .jwignore.');
  }
  return normalized;
}

function wildcardExpression(pattern) {
  let expression = '';
  const special = new Set(['.', '+', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\']);
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === '*' && pattern[index + 1] === '*') {
      expression += '.*';
      index += 1;
    } else if (character === '*') expression += '[^/]*';
    else if (character === '?') expression += '[^/]';
    else expression += special.has(character) ? `\\${character}` : character;
  }
  return expression;
}

function ignorePatternMatches(filePath, rawPattern) {
  let pattern = String(rawPattern || '').trim().replace(/\\/g, '/');
  if (!pattern || pattern.startsWith('#') || pattern.startsWith('!')) return false;
  const normalized = normalizeItemPath(filePath);
  pattern = pattern.replace(/^\//, '');
  const directory = pattern.endsWith('/');
  if (directory) pattern = pattern.slice(0, -1);
  const hasSlash = pattern.includes('/');
  const prefix = hasSlash ? '^' : '(^|/)';
  const suffix = directory ? '(/.*)?$' : '$';
  return new RegExp(prefix + wildcardExpression(pattern) + suffix).test(normalized);
}

function isIgnoredPath(rootPath, filePath) {
  let contents = '';
  try { contents = fs.readFileSync(path.join(rootPath, '.jwignore'), 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let ignored = false;
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    const negated = trimmed.startsWith('!');
    const pattern = negated ? trimmed.slice(1) : trimmed;
    if (ignorePatternMatches(filePath, pattern)) ignored = !negated;
  }
  return ignored;
}

function folderPattern(filePath) {
  const normalized = normalizeItemPath(filePath);
  const directory = path.posix.dirname(normalized);
  return directory === '.' ? null : `${directory}/`;
}

function addIgnorePattern(rootPath, pattern) {
  const normalized = normalizeItemPath(pattern);
  const ignorePath = path.join(rootPath, '.jwignore');
  let contents = '';
  try { contents = fs.readFileSync(ignorePath, 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const entries = contents.split(/\r?\n/).map((line) => line.trim());
  if (entries.includes(normalized)) return false;
  const prefix = contents && !contents.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(ignorePath, `${prefix}${normalized}\n`, 'utf8');
  return true;
}

function buildChangeTree(changes, options = {}) {
  const compact = options.compact !== false;
  const root = {
    name: '',
    path: '',
    children: new Map(),
    files: [],
  };

  for (const change of changes) {
    const rawPath = String(change.path || '').replace(/\\/g, '/').replace(/^\//, '');
    const parts = rawPath.split('/');
    const fileName = parts.pop();

    let curr = root;
    let accumulatedPath = '';
    for (const part of parts) {
      accumulatedPath = accumulatedPath ? `${accumulatedPath}/${part}` : part;
      if (!curr.children.has(part)) {
        curr.children.set(part, {
          name: part,
          path: accumulatedPath,
          children: new Map(),
          files: [],
        });
      }
      curr = curr.children.get(part);
    }

    curr.files.push({
      type: 'file',
      name: fileName,
      path: rawPath,
      change,
    });
  }

  function processNode(node, isRoot = false) {
    let subDirs = Array.from(node.children.values()).map((child) => processNode(child, false));
    let files = [...node.files].sort((a, b) => a.name.localeCompare(b.name));

    let displayName = node.name;
    let finalPath = node.path;

    if (compact && !isRoot) {
      while (files.length === 0 && subDirs.length === 1) {
        const onlyChild = subDirs[0];
        displayName = `${displayName} \\ ${onlyChild.name}`;
        finalPath = onlyChild.path;
        files = onlyChild.files;
        subDirs = onlyChild.subDirs;
      }
    }

    subDirs.sort((a, b) => a.name.localeCompare(b.name));

    const totalCount = files.length + subDirs.reduce((acc, d) => acc + d.changeCount, 0);

    return {
      type: 'dir',
      name: displayName,
      path: finalPath,
      subDirs,
      files,
      changeCount: totalCount,
      allChildren: [...subDirs, ...files],
    };
  }

  const processedRoot = processNode(root, true);
  return processedRoot.allChildren;
}

class JwPanelProvider {
  constructor(vscode, runner, getRoot) {
    this.vscode = vscode;
    this.runner = runner;
    this.getRoot = getRoot;
    this.view = null;
    this.messageValue = '';
    this.activeServer = null;
    this.commitHistory = [];
    this.refreshVersion = 0;
    this.refreshTimer = null;
    this.snapshotProvider = new JwSnapshotProvider(getRoot);
  }

  subscriptions() {
    return [this.vscode.workspace.registerTextDocumentContentProvider('jw-snapshot', this.snapshotProvider)];
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html();
    view.webview.onDidReceiveMessage((message) => void this.handleMessage(message));
    view.onDidDispose(() => { if (this.view === view) this.view = null; });
    void this.refresh();
  }

  message() { return this.messageValue.trim(); }

  clearMessage() {
    this.messageValue = '';
    this.post({ type: 'clearMessage' });
  }

  scheduleRefresh(delay = 300) {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.refresh();
    }, delay);
  }

  post(value) {
    if (this.view) void this.view.webview.postMessage(value);
  }

  handleDeployLogLine(line) {
    if (!line) return;
    let stage = null;
    let text = line;
    let percent = null;

    if (line.includes('Executando comando pré-deploy')) {
      stage = 'pre-deploy';
    } else if (line.includes('Conectando ao servidor')) {
      stage = 'connecting';
    } else if (line.includes('Parando processo PM2')) {
      stage = 'pm2-stop';
    } else if (line.includes('Criando backup de segurança') || line.includes('Limpeza automática')) {
      stage = 'backup';
    } else if (line.includes('Iniciando transferência')) {
      stage = 'uploading';
      percent = 0;
    } else if (line.includes('Executando comando pós-deploy') || line.includes('Executando comandos pós-deploy')) {
      stage = 'post-deploy';
      percent = 100;
    } else if (line.includes('Iniciando processo PM2')) {
      stage = 'pm2-start';
    } else if (line.includes('Deploy concluído com sucesso') || line.includes('Rollback concluído com sucesso')) {
      stage = 'done';
      percent = 100;
    }

    const pctMatch = line.match(/(\d+)%/);
    if (pctMatch) {
      percent = Number(pctMatch[1]);
      stage = 'uploading';
    }

    if (stage) {
      this.post({
        type: 'deployProgress',
        stage,
        text,
        percent,
      });
    }
  }

  async refresh() {
    const rootPath = this.getRoot();
    const version = ++this.refreshVersion;
    if (!rootPath || !fs.existsSync(path.join(rootPath, '.jw'))) {
      this.post({ type: 'state', initialized: false, project: rootPath ? path.basename(rootPath) : 'JW Deploy', changes: [] });
      return [];
    }
    this.post({ type: 'busy', value: true });
    try {
      const output = await this.runner.capture(['status'], { cwd: rootPath });
      if (version !== this.refreshVersion) return [];
      const snapshot = lastSnapshot(rootPath);
      const changes = parseStatus(output)
        .filter((change) => !isIgnoredPath(rootPath, change.path))
        .map((change) => ({ ...change, oldHash: snapshot[change.path] || null }));
      const projState = readProjectState(rootPath);
      if (!this.activeServer && projState.servers && projState.servers.length > 0) {
        this.activeServer = projState.servers[0];
      }
      this.post({
        type: 'state',
        initialized: true,
        project: path.basename(rootPath),
        changes,
        servers: projState.servers || [],
        activeServer: this.activeServer,
        pendingByServer: projState.pendingByServer || {},
        pendingCommits: projState.pendingCommits || 0,
      });
      return changes;
    } catch (error) {
      if (version === this.refreshVersion) this.post({ type: 'error', message: error.message, changes: [] });
      return [];
    } finally {
      if (version === this.refreshVersion) this.post({ type: 'busy', value: false });
    }
  }

  snapshotUri(change, empty = false) {
    return this.vscode.Uri.from({
      scheme: 'jw-snapshot',
      path: `/${change.path}`,
      query: empty || !change.oldHash ? '' : `hash=${change.oldHash}`,
    });
  }

  async openChange(change) {
    const rootPath = this.getRoot();
    if (!rootPath || !change) return;
    const current = this.vscode.Uri.file(path.resolve(rootPath, ...change.path.split('/')));
    if (change.status === 'A') {
      await this.vscode.window.showTextDocument(current, { preview: true });
      return;
    }
    await this.vscode.commands.executeCommand(
      'vscode.diff',
      this.snapshotUri(change),
      change.status === 'D' ? this.snapshotUri(change, true) : current,
      `${path.basename(change.path)} (commit JW ↔ atual)`,
      { preview: true },
    );
  }

  async openIgnore() {
    const rootPath = this.getRoot();
    if (!rootPath) throw new Error('Nenhum projeto JW foi encontrado.');
    const ignorePath = path.join(rootPath, '.jwignore');
    if (!fs.existsSync(ignorePath)) fs.writeFileSync(ignorePath, '', 'utf8');
    await this.vscode.window.showTextDocument(this.vscode.Uri.file(ignorePath), { preview: false });
  }

  async ignore(itemPath, directory = false) {
    try {
      const rootPath = this.getRoot();
      if (!rootPath || !fs.existsSync(path.join(rootPath, '.jw'))) throw new Error('Nenhum projeto JW inicializado foi encontrado.');
      const pattern = directory ? folderPattern(itemPath) : normalizeItemPath(itemPath);
      if (!pattern) {
        this.vscode.window.showInformationMessage('Esse arquivo está na raiz; use “Adicionar arquivo ao .jwignore”.');
        return;
      }
      const added = addIgnorePattern(rootPath, pattern);
      const saved = fs.readFileSync(path.join(rootPath, '.jwignore'), 'utf8').split(/\r?\n/).map((line) => line.trim()).includes(pattern);
      if (!saved) throw new Error('A gravação não pôde ser confirmada.');
      const selection = await this.vscode.window.showInformationMessage((added ? pattern + ' foi adicionado ao .jwignore.' : pattern + ' já existe no .jwignore.'), 'Abrir .jwignore');
      if (selection === 'Abrir .jwignore') await this.openIgnore();
      await this.refresh();
    } catch (error) {
      this.vscode.window.showErrorMessage('JW Deploy: não foi possível atualizar o .jwignore: ' + error.message);
    }
  }

  async handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'ready' || message.type === 'refresh') return this.refresh();
    if (message.type === 'selectServer') {
      this.activeServer = message.server;
      this.vscode.commands.executeCommand('jw.serverChanged', message.server);
      return;
    }
    if (message.type === 'message') { this.messageValue = String(message.value || ''); return; }
    if (message.type === 'commit') {
      this.messageValue = String(message.value || '');
      if (this.messageValue && !this.commitHistory.includes(this.messageValue)) {
        this.commitHistory.unshift(this.messageValue);
        if (this.commitHistory.length > 20) this.commitHistory.pop();
        this.post({ type: 'history', history: this.commitHistory });
      }
      return this.vscode.commands.executeCommand('jw.panel.commit', message.mode || 'commit');
    }
    if (message.type === 'open') return this.openChange(message.change);
    if (message.type === 'ignoreFile') return this.ignore(message.path, false);
    if (message.type === 'ignoreFolder') return this.ignore(message.path, true);
    if (message.type === 'openIgnore') return this.openIgnore();
    if (message.type === 'copyPath') return this.vscode.env.clipboard.writeText(String(message.path || ''));
    if (message.type === 'command' && [
      'jw.deploy', 'jw.deployPreview', 'jw.history', 'jw.openTerminal',
      'jw.rollback', 'jw.ports', 'jw.openFirewallPort',
      'jw.openSetupStudio', 'jw.initializeProject', 'jw.configureServers',
    ].includes(message.command)) {
      return this.vscode.commands.executeCommand(message.command);
    }
  }

  html() {
    const nonce = crypto.randomBytes(16).toString('hex');
    return `<!doctype html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
* { box-sizing: border-box; }
body {
  padding: 0 8px 12px;
  margin: 0;
  color: var(--vscode-foreground);
  font: 13px var(--vscode-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif);
  user-select: none;
}
.composer { padding-top: 4px; }
.message-box-wrap { position: relative; }
.message {
  width: 100%;
  height: 32px;
  min-height: 32px;
  resize: vertical;
  padding: 6px 8px;
  color: var(--vscode-input-foreground);
  background: var(--vscode-input-background);
  border: 1px solid var(--vscode-input-border, transparent);
  border-radius: 2px;
  outline: none;
  font: inherit;
  line-height: 1.3;
}
.message:focus { border-color: var(--vscode-focusBorder); }
.action-wrap {
  position: relative;
  display: flex;
  margin-top: 8px;
}
.commit {
  flex: 1;
  height: 26px;
  border: 0;
  border-radius: 2px 0 0 2px;
  color: var(--vscode-button-foreground);
  background: var(--vscode-button-background);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background 0.15s ease, color 0.15s ease;
}
.commit.deploy-mode {
  background: var(--vscode-statusBarItem-prominentBackground, #0e639c);
  color: #ffffff;
}
.commit:hover, .chevron:hover { background: var(--vscode-button-hoverBackground); }
.commit.deploy-mode:hover {
  background: var(--vscode-statusBarItem-prominentHoverBackground, #1177bb);
}
.chevron {
  width: 28px;
  border: 0;
  border-left: 1px solid color-mix(in srgb, var(--vscode-button-foreground) 30%, transparent);
  border-radius: 0 2px 2px 0;
  color: var(--vscode-button-foreground);
  background: var(--vscode-button-background);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
}
.menu {
  display: none;
  position: absolute;
  z-index: 50;
  right: 0;
  top: 29px;
  min-width: 200px;
  padding: 4px 0;
  background: var(--vscode-menu-background, #252526);
  color: var(--vscode-menu-foreground, #cccccc);
  border: 1px solid var(--vscode-menu-border, #454545);
  box-shadow: 0 4px 12px var(--vscode-widget-shadow, rgba(0,0,0,0.36));
  border-radius: 3px;
}
.menu.open { display: block; }
.menu-item {
  padding: 5px 12px;
  cursor: pointer;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.menu-item:hover {
  background: var(--vscode-menu-selectionBackground, #04395e);
  color: var(--vscode-menu-selectionForeground, #ffffff);
}
.toolbar-quick {
  display: flex;
  gap: 4px;
  margin-top: 8px;
}
.tool {
  border: 1px solid var(--vscode-button-secondaryBorder, transparent);
  background: var(--vscode-button-secondaryBackground, rgba(255,255,255,0.06));
  color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
  padding: 3px 8px;
  cursor: pointer;
  border-radius: 3px;
  font-size: 11px;
  display: flex;
  align-items: center;
  gap: 4px;
}
.tool:hover { background: var(--vscode-button-secondaryHoverBackground, rgba(255,255,255,0.12)); }

/* Section Header */
.section { margin: 12px -8px 0; }
.section-header {
  height: 26px;
  display: flex;
  align-items: center;
  padding: 0 6px 0 8px;
  cursor: pointer;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--vscode-sideBarSectionHeader-foreground, inherit);
}
.section-header:hover { background: var(--vscode-list-hoverBackground); }
.section-title {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  overflow: hidden;
}
.twisty {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  color: var(--vscode-icon-foreground);
}
.header-count {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  background: var(--vscode-badge-background, #4d4d4d);
  color: var(--vscode-badge-foreground, #ffffff);
  font-size: 10px;
  font-weight: 600;
  margin-left: 4px;
}
.header-actions {
  display: none;
  align-items: center;
  gap: 2px;
}
.section-header:hover .header-actions { display: flex; }
.header-btn {
  width: 20px;
  height: 20px;
  border: 0;
  background: transparent;
  color: var(--vscode-icon-foreground, var(--vscode-foreground));
  cursor: pointer;
  border-radius: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  padding: 0;
}
.header-btn:hover { background: var(--vscode-toolbar-hoverBackground, rgba(255,255,255,0.1)); }

/* Tree & List Container */
.changes.collapsed { display: none; }
.tree-container { padding: 2px 0; }

/* Tree Node Rows */
.tree-row {
  height: 22px;
  display: flex;
  align-items: center;
  cursor: pointer;
  white-space: nowrap;
  border-radius: 2px;
  position: relative;
}
.tree-row:hover { background: var(--vscode-list-hoverBackground, rgba(255,255,255,0.07)); }
.tree-row.active { background: var(--vscode-list-activeSelectionBackground, #04395e); color: var(--vscode-list-activeSelectionForeground, #fff); }

/* Tree Folder */
.folder-row { font-size: 12.5px; font-weight: 500; }
.folder-twisty {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  color: var(--vscode-icon-foreground);
}
.folder-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  margin-right: 4px;
  font-size: 13px;
  color: var(--vscode-symbolIcon-folderForeground, #dcb67a);
}
.folder-name {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--vscode-foreground);
}
.folder-badge {
  margin-left: auto;
  margin-right: 8px;
  font-size: 10px;
  color: var(--vscode-descriptionForeground, #888);
  font-weight: 600;
}

/* Tree File */
.file-row { font-size: 12.5px; }
.file-row.deleted .file-name { text-decoration: line-through; opacity: 0.75; }
.file-name {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--vscode-foreground);
}
.file-folder-desc {
  margin-left: 6px;
  color: var(--vscode-descriptionForeground, #888);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.file-status {
  margin-left: auto;
  padding: 0 8px 0 6px;
  font-size: 11.5px;
  font-weight: 700;
}
.file-status.A, .file-status.U { color: var(--vscode-gitDecoration-addedResourceForeground, #73c991); }
.file-status.M { color: var(--vscode-gitDecoration-modifiedResourceForeground, #e2c08d); }
.file-status.D { color: var(--vscode-gitDecoration-deletedResourceForeground, #c74e39); }
.file-status.R { color: var(--vscode-gitDecoration-renamedResourceForeground, #73c991); }

.more-btn {
  display: none;
  border: 0;
  background: transparent;
  color: var(--vscode-icon-foreground, var(--vscode-foreground));
  cursor: pointer;
  padding: 0 4px;
  margin-right: 4px;
  border-radius: 2px;
  font-size: 13px;
  line-height: 1;
}
.tree-row:hover .more-btn { display: block; }
.more-btn:hover { background: var(--vscode-toolbar-hoverBackground, rgba(255,255,255,0.15)); }

.folder-icon-svg, .file-icon-svg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-right: 6px;
  flex-shrink: 0;
}
.folder-icon-svg svg, .file-icon-svg svg {
  width: 16px;
  height: 16px;
  display: block;
}

/* Folder Children Group */
.folder-children { display: block; }
.folder-children.collapsed { display: none; }

.empty, .error {
  padding: 12px 14px;
  color: var(--vscode-descriptionForeground);
  line-height: 1.45;
  font-size: 12.5px;
}
.error { color: var(--vscode-errorForeground); }
.context { position: fixed; top: 0; left: 0; }
.busy { opacity: .55; pointer-events: none; }

/* Environment bar */
.env-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0 8px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--vscode-sideBar-border, rgba(255,255,255,0.08));
  overflow-x: auto;
}
.env-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  color: var(--vscode-descriptionForeground);
  flex-shrink: 0;
}
.env-pills {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.env-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 10px;
  font-size: 11px;
  cursor: pointer;
  background: var(--vscode-badge-background, #3a3d41);
  color: var(--vscode-badge-foreground, #fff);
  border: 1px solid transparent;
}
.env-pill:hover { opacity: 0.85; }
.env-pill.active {
  background: var(--vscode-button-background);
  color: var(--vscode-button-foreground);
  border-color: var(--vscode-focusBorder);
  font-weight: 600;
}
.env-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 4px;
  border-radius: 8px;
  font-size: 9px;
  background: rgba(0,0,0,0.3);
}

/* Composer chips */
.composer-chips {
  display: flex;
  gap: 4px;
  margin-bottom: 6px;
  flex-wrap: wrap;
}
.chip {
  border: 1px solid var(--vscode-button-secondaryBorder, transparent);
  background: var(--vscode-button-secondaryBackground, rgba(255,255,255,0.06));
  color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 10.5px;
  cursor: pointer;
}
.chip:hover {
  background: var(--vscode-button-secondaryHoverBackground, rgba(255,255,255,0.12));
}

/* Inline deploy progress */
.deploy-progress {
  margin: 8px 0;
  padding: 8px;
  background: var(--vscode-editor-inactiveSelectionBackground, rgba(255,255,255,0.04));
  border: 1px solid var(--vscode-widget-border, rgba(255,255,255,0.1));
  border-radius: 4px;
}
.progress-bar-wrap {
  height: 4px;
  background: var(--vscode-progressBar-background, rgba(255,255,255,0.1));
  border-radius: 2px;
  overflow: hidden;
  margin-bottom: 6px;
}
.progress-bar-fill {
  height: 100%;
  width: 0%;
  background: var(--vscode-progressBar-background, #007acc);
  transition: width 0.3s ease;
}
.progress-text {
  font-size: 11px;
  color: var(--vscode-descriptionForeground);
  margin-bottom: 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.stepper {
  display: grid;
  grid-template-columns: 1fr;
  gap: 3px;
  font-size: 11px;
}
.step {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--vscode-disabledForeground, #888);
}
.step.active {
  color: var(--vscode-focusBorder, #007acc);
  font-weight: 600;
}
.step.done {
  color: var(--vscode-gitDecoration-untrackedResourceForeground, #73c991);
}
.step-icon {
  font-size: 10px;
  width: 14px;
  text-align: center;
}
.setup-cta-card {
  margin: 12px 2px;
  padding: 16px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--vscode-button-background, #0e639c) 10%, var(--vscode-sideBar-background, #252526));
  border: 1px solid color-mix(in srgb, var(--vscode-focusBorder, #007fd4) 35%, transparent);
  text-align: center;
}
.setup-cta-badge {
  width: 38px;
  height: 38px;
  margin: 0 auto 10px;
  border-radius: 10px;
  background: linear-gradient(135deg, #2563eb, #0ea5e9);
  color: #ffffff;
  font-weight: 800;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.setup-cta-title {
  font-weight: 700;
  font-size: 13.5px;
  margin-bottom: 5px;
}
.setup-cta-desc {
  font-size: 11.5px;
  color: var(--vscode-descriptionForeground);
  margin-bottom: 12px;
  line-height: 1.45;
}
.setup-cta-btn {
  width: 100%;
  padding: 8px 12px;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  color: var(--vscode-button-foreground);
  background: var(--vscode-button-background);
  margin-bottom: 6px;
}
.setup-cta-btn:hover {
  background: var(--vscode-button-hoverBackground);
}
.setup-cta-btn.secondary {
  background: transparent;
  color: var(--vscode-foreground);
  border: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.3));
  margin-bottom: 0;
}
.setup-cta-btn.secondary:hover {
  background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
}
.ui-svg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  vertical-align: middle;
}
.ui-svg svg {
  width: 100%;
  height: 100%;
  display: block;
}
.step-icon .ui-svg {
  width: 12px;
  height: 12px;
}
</style>
</head>
<body>
<div id="app">
  <div id="envBar" class="env-bar" style="display: none;">
    <span class="env-label">Ambiente:</span>
    <div id="envPills" class="env-pills"></div>
  </div>

  <div class="composer">
    <div class="composer-chips">
      <button type="button" class="chip" data-prefix="feat: ">feat</button>
      <button type="button" class="chip" data-prefix="fix: ">fix</button>
      <button type="button" class="chip" data-prefix="refactor: ">refactor</button>
      <button type="button" class="chip" data-prefix="chore: ">chore</button>
      <button type="button" class="chip" data-prefix="deploy: ">deploy</button>
    </div>
    <div class="message-box-wrap">
      <textarea id="message" class="message" rows="1" placeholder="Mensagem (Ctrl+Enter para fazer commit JW)"></textarea>
    </div>
    <div class="action-wrap">
      <button id="commit" class="commit">${uiIcon('check')} Confirmação</button>
      <button id="chevron" class="chevron" title="Mais opções">${uiIcon('chevronDown')}</button>
      <div id="actions" class="menu">
        <div class="menu-item" data-mode="commit">${uiIcon('check')} Commit JW</div>
        <div class="menu-item" data-mode="recommit">${uiIcon('recommit')} Recommit completo (-r)</div>
        <div class="menu-item" data-mode="commitDeploy">${uiIcon('cloudUpload')} Commit &amp; Deploy JW</div>
        <div class="menu-item" data-command="jw.deployPreview">${uiIcon('eye')} Simular deploy</div>
        <div class="menu-item" data-command="jw.deploy">${uiIcon('upload')} Executar deploy</div>
        <div class="menu-item" data-command="jw.rollback">${uiIcon('rollback')} Rollback (Reverter último)</div>
        <div class="menu-item" data-command="jw.ports">${uiIcon('ports')} Portas disponíveis</div>
        <div class="menu-item" data-command="jw.openFirewallPort">${uiIcon('shield')} Abrir porta firewall</div>
        <div class="menu-item" data-command="jw.openSetupStudio">${uiIcon('settings')} Configuração Visual (.jw &amp; PM2)</div>
        <div class="menu-item" data-command="jw.configureServers">${uiIcon('server')} Servidores Globais</div>
      </div>
    </div>

    <div id="deployProgress" class="deploy-progress" style="display: none;">
      <div class="progress-bar-wrap">
        <div id="progressBar" class="progress-bar-fill"></div>
      </div>
      <div id="progressText" class="progress-text">Iniciando...</div>
      <div id="stepper" class="stepper">
        <div class="step" data-step="pre-deploy"><span class="step-icon">${uiIcon('circle')}</span> Build Local (Pré-deploy)</div>
        <div class="step" data-step="connecting"><span class="step-icon">${uiIcon('circle')}</span> Conexão Remota</div>
        <div class="step" data-step="pm2-stop"><span class="step-icon">${uiIcon('circle')}</span> Parar PM2</div>
        <div class="step" data-step="backup"><span class="step-icon">${uiIcon('circle')}</span> Backup de Segurança</div>
        <div class="step" data-step="uploading"><span class="step-icon">${uiIcon('circle')}</span> Envio de Arquivos</div>
        <div class="step" data-step="post-deploy"><span class="step-icon">${uiIcon('circle')}</span> Comandos Pós-deploy</div>
        <div class="step" data-step="pm2-start"><span class="step-icon">${uiIcon('circle')}</span> Iniciar PM2</div>
      </div>
    </div>

    <div class="toolbar-quick">
      <button class="tool" data-command="jw.deploy">${uiIcon('cloudUpload')} Deploy</button>
      <button class="tool" data-command="jw.rollback" title="Reverter último deploy no servidor ativo">${uiIcon('rollback')} Rollback</button>
      <button class="tool" id="refresh">${uiIcon('refresh')} Atualizar</button>
      <button class="tool" data-command="jw.openTerminal">${uiIcon('terminal')} Terminal</button>
    </div>
  </div>

  <div class="section">
    <div id="sectionHeader" class="section-header">
      <div class="section-title">
        <span id="twisty" class="twisty">${uiIcon('chevronDown')}</span>
        <span>Alterações</span>
        <span id="count" class="header-count">0</span>
      </div>
      <div class="header-actions" onclick="event.stopPropagation()">
        <button id="btnToggleView" class="header-btn" title="Alternar modo de exibição (Árvore / Lista)">${uiIcon('treeView')}</button>
        <button id="btnCollapseAll" class="header-btn" title="Recolher todas as pastas">${uiIcon('collapseAll')}</button>
        <button id="btnRefreshSection" class="header-btn" title="Atualizar">${uiIcon('refresh')}</button>
      </div>
    </div>
    <div id="changes" class="changes"></div>
  </div>
</div>

<div id="context" class="menu context"></div>

<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const app = document.getElementById('app');
const envBar = document.getElementById('envBar');
const envPills = document.getElementById('envPills');
const input = document.getElementById('message');
const changes = document.getElementById('changes');
const count = document.getElementById('count');
const actions = document.getElementById('actions');
const context = document.getElementById('context');
const deployProgress = document.getElementById('deployProgress');
const progressBar = document.getElementById('progressBar');
const progressText = document.getElementById('progressText');
const stepper = document.getElementById('stepper');
const btnToggleView = document.getElementById('btnToggleView');
const btnCollapseAll = document.getElementById('btnCollapseAll');
const btnRefreshSection = document.getElementById('btnRefreshSection');

let state = { changes: [], servers: [], activeServer: null };
let viewMode = 'tree';
let commitHistory = [];
let historyIndex = -1;
let mainButtonMode = 'commit';
const collapsedDirs = new Set();

const send = (m) => vscode.postMessage(m);
const UI_ICONS = ${JSON.stringify(SVG_ICONS)};
function icon(name) {
  return UI_ICONS[name] ? '<span class="ui-svg" aria-hidden="true">' + UI_ICONS[name] + '</span>' : '';
}

function autoGrow() {
  input.style.height = 'auto';
  input.style.height = Math.min(120, Math.max(32, input.scrollHeight)) + 'px';
}

input.addEventListener('input', () => {
  autoGrow();
  send({ type: 'message', value: input.value });
});

input.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'Enter') {
    e.preventDefault();
    commit('commit');
  } else if (e.key === 'ArrowUp' && (input.selectionStart === 0 || !input.value)) {
    if (commitHistory.length > 0 && historyIndex < commitHistory.length - 1) {
      historyIndex += 1;
      input.value = commitHistory[historyIndex];
      autoGrow();
      send({ type: 'message', value: input.value });
      e.preventDefault();
    }
  } else if (e.key === 'ArrowDown' && historyIndex >= 0) {
    historyIndex -= 1;
    input.value = historyIndex >= 0 ? commitHistory[historyIndex] : '';
    autoGrow();
    send({ type: 'message', value: input.value });
    e.preventDefault();
  }
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.onclick = () => {
    const prefix = chip.dataset.prefix;
    if (!input.value.startsWith(prefix)) {
      input.value = prefix + input.value.replace(/^(feat|fix|refactor|chore|deploy):?\s*/i, '');
    }
    input.focus();
    autoGrow();
    send({ type: 'message', value: input.value });
  };
});

function commit(mode) {
  if (mainButtonMode === 'deploy') {
    send({ type: 'command', command: 'jw.deploy' });
    return;
  }
  send({ type: 'commit', mode: mode || 'commit', value: input.value });
}

function updateMainActionButton() {
  const commitBtn = document.getElementById('commit');
  const activeSrv = state.activeServer || (state.servers && state.servers[0]);
  const serverPending = (state.pendingByServer && activeSrv && state.pendingByServer[activeSrv] !== undefined)
    ? state.pendingByServer[activeSrv]
    : (state.pendingCommits || 0);

  const hasUncommittedChanges = state.changes && state.changes.length > 0;

  // Se não houver alterações locais a commitar e existirem commits pendentes de deploy no servidor ativo,
  // ou se um commit acabou de ser gravado, exibe botão "Deploy"
  if (!hasUncommittedChanges && serverPending > 0) {
    mainButtonMode = 'deploy';
    commitBtn.innerHTML = icon('cloudUpload') + ' Deploy (' + serverPending + ')';
    commitBtn.classList.add('deploy-mode');
    commitBtn.title = 'Executar deploy (jw push) para ' + (activeSrv || 'servidor');
  } else {
    mainButtonMode = 'commit';
    commitBtn.innerHTML = icon('check') + ' Confirmação';
    commitBtn.classList.remove('deploy-mode');
    commitBtn.title = 'Criar commit JW (jw commit)';
  }
}

document.getElementById('commit').onclick = () => {
  if (mainButtonMode === 'deploy') {
    send({ type: 'command', command: 'jw.deploy' });
  } else {
    commit('commit');
  }
};
document.getElementById('chevron').onclick = (e) => {
  e.stopPropagation();
  actions.classList.toggle('open');
};
document.getElementById('refresh').onclick = () => send({ type: 'refresh' });
btnRefreshSection.onclick = () => send({ type: 'refresh' });

document.querySelectorAll('[data-command]').forEach((el) => {
  el.onclick = () => send({ type: 'command', command: el.dataset.command });
});
document.querySelectorAll('[data-mode]').forEach((el) => {
  el.onclick = () => commit(el.dataset.mode);
});

document.getElementById('sectionHeader').onclick = () => {
  changes.classList.toggle('collapsed');
  document.getElementById('twisty').innerHTML = changes.classList.contains('collapsed') ? icon('chevronRight') : icon('chevronDown');
};

btnToggleView.onclick = (e) => {
  e.stopPropagation();
  viewMode = viewMode === 'tree' ? 'list' : 'tree';
  btnToggleView.innerHTML = viewMode === 'tree' ? icon('treeView') : icon('listView');
  btnToggleView.title = viewMode === 'tree' ? 'Visualizar como lista' : 'Visualizar como árvore';
  render();
};

btnCollapseAll.onclick = (e) => {
  e.stopPropagation();
  const allFolderChildren = changes.querySelectorAll('.folder-children');
  const allFolderTwisties = changes.querySelectorAll('.folder-twisty');
  allFolderChildren.forEach((el) => el.classList.add('collapsed'));
  allFolderTwisties.forEach((el) => el.innerHTML = icon('chevronRight'));
  changes.querySelectorAll('[data-dirpath]').forEach((el) => {
    collapsedDirs.add(el.dataset.dirpath);
  });
};

document.addEventListener('click', () => {
  actions.classList.remove('open');
  context.classList.remove('open');
});

const MATERIAL_ICONS = {
  folder: '<svg viewBox="0 0 16 16" fill="none"><path d="M1.5 3C1.5 2.45 1.95 2 2.5 2H6L7.5 3.5H13.5C14.05 3.5 14.5 3.95 14.5 4.5V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V3Z" fill="#FFA000"/><path d="M1.5 5.5H14.5V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V5.5Z" fill="#FFCA28"/></svg>',
  folderOpen: '<svg viewBox="0 0 16 16" fill="none"><path d="M1.5 3C1.5 2.45 1.95 2 2.5 2H6L7.5 3.5H13.5C14.05 3.5 14.5 3.95 14.5 4.5V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V3Z" fill="#FFA000"/><path d="M1.5 7H14.5L13 13.5H1.5V7Z" fill="#FFD54F"/></svg>',
  cs: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#68217A"/><path d="M7.8 8C7.8 6.5 6.7 5.4 5.2 5.4C3.7 5.4 2.6 6.5 2.6 8C2.6 9.5 3.7 10.6 5.2 10.6C6.7 10.6 7.8 9.5 7.8 8Z" stroke="#FFFFFF" stroke-width="1.2" fill="none"/><path d="M6.8 6.5C6.4 5.9 5.8 5.6 5.2 5.6C3.9 5.6 2.9 6.7 2.9 8C2.9 9.3 3.9 10.4 5.2 10.4C5.8 10.4 6.4 10.1 6.8 9.5" stroke="#FFFFFF" stroke-width="1.2" fill="none"/><text x="11.5" y="11" fill="#fff" font-family="sans-serif" font-size="7.5" font-weight="bold" text-anchor="middle">#</text></svg>',
  ts: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#3178C6"/><text x="8" y="11.5" fill="#fff" font-family="Segoe UI, sans-serif" font-size="9" font-weight="bold" text-anchor="middle">TS</text></svg>',
  angular: '<svg viewBox="0 0 16 16" fill="none"><path d="M8 1.5L1.5 3.8L2.5 11.5L8 14.5L13.5 11.5L14.5 3.8L8 1.5Z" fill="#DD0031"/><path d="M8 1.5V14.5L13.5 11.5L14.5 3.8L8 1.5Z" fill="#C3002F"/><path d="M8 3.5L4.5 11.2H6L6.7 9.5H9.3L10 11.2H11.5L8 3.5ZM8 6.2L8.8 8.2H7.2L8 6.2Z" fill="#FFFFFF"/></svg>',
  js: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#F7DF1E"/><text x="8" y="11.5" fill="#000" font-family="Segoe UI, sans-serif" font-size="9" font-weight="bold" text-anchor="middle">JS</text></svg>',
  react: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#20232A"/><ellipse cx="8" cy="8" rx="6" ry="2.2" stroke="#00D8FF" stroke-width="0.8" transform="rotate(0 8 8)"/><ellipse cx="8" cy="8" rx="6" ry="2.2" stroke="#00D8FF" stroke-width="0.8" transform="rotate(60 8 8)"/><ellipse cx="8" cy="8" rx="6" ry="2.2" stroke="#00D8FF" stroke-width="0.8" transform="rotate(120 8 8)"/><circle cx="8" cy="8" r="1.2" fill="#00D8FF"/></svg>',
  html: '<svg viewBox="0 0 16 16" fill="none"><path d="M2 1.5L3.2 13.5L8 15L12.8 13.5L14 1.5H2Z" fill="#E44D26"/><path d="M8 2.7V13.8L11.8 12.7L12.8 2.7H8Z" fill="#F16529"/><path d="M5.2 4.5H10.8L10.6 6.3H6.8L7 8.2H10.4L10 11.5L8 12.1L6 11.5L5.9 9.8H4.2L4.4 12.6L8 13.6L11.6 12.6L12.2 4.5H5.2Z" fill="#FFFFFF"/></svg>',
  css: '<svg viewBox="0 0 16 16" fill="none"><path d="M2 1.5L3.2 13.5L8 15L12.8 13.5L14 1.5H2Z" fill="#1572B6"/><path d="M8 2.7V13.8L11.8 12.7L12.8 2.7H8Z" fill="#33A9DC"/><path d="M5.2 4.5H10.8L10.6 6.3H6.8L7 8.2H10.4L10 11.5L8 12.1L6 11.5L5.9 9.8H4.2L4.4 12.6L8 13.6L11.6 12.6L12.2 4.5H5.2Z" fill="#FFFFFF"/></svg>',
  scss: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#C6538C"/><text x="8" y="11.5" fill="#fff" font-family="Segoe UI, sans-serif" font-size="8" font-weight="bold" text-anchor="middle">SCSS</text></svg>',
  json: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#FFB300"/><text x="8" y="11.5" fill="#000" font-family="Segoe UI, sans-serif" font-size="10" font-weight="bold" text-anchor="middle">{}</text></svg>',
  config: '<svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" fill="#546E7A"/><path d="M8 5C6.34 5 5 6.34 5 8C5 9.66 6.34 11 8 11C9.66 11 11 9.66 11 8C11 6.34 9.66 5 8 5ZM8 9.5C7.17 9.5 6.5 8.83 6.5 8C6.5 7.17 7.17 6.5 8 6.5C8.83 6.5 9.5 7.17 9.5 8C9.5 8.83 8.83 9.5 8 9.5Z" fill="#ECEFF1"/></svg>',
  md: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#083FA1"/><path d="M2.5 4.5V11.5H4.5V8L6 10L7.5 8V11.5H9.5V4.5H7.5L6 7L4.5 4.5H2.5ZM12 4.5V8.5H10.5L12.5 11.5L14.5 8.5H13V4.5H12Z" fill="#FFFFFF"/></svg>',
  git: '<svg viewBox="0 0 16 16" fill="none"><path d="M14.7 7.3L8.7 1.3C8.3 0.9 7.7 0.9 7.3 1.3L1.3 7.3C0.9 7.7 0.9 8.3 1.3 8.7L7.3 14.7C7.7 15.1 8.3 15.1 8.7 14.7L14.7 8.7C15.1 8.3 15.1 7.7 14.7 7.3Z" fill="#F05032"/><circle cx="6" cy="8" r="1.3" fill="#FFFFFF"/><circle cx="10" cy="6" r="1.3" fill="#FFFFFF"/><circle cx="10" cy="10" r="1.3" fill="#FFFFFF"/></svg>',
  image: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#26A69A"/><circle cx="5" cy="5" r="1.5" fill="#E0F2F1"/><path d="M2 13L6 8L9 11.5L11 9L14 13H2Z" fill="#B2DFDB"/></svg>',
  sql: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#F29111"/><ellipse cx="8" cy="4" rx="5" ry="2" fill="#FFE082"/><path d="M3 4V12C3 13.1 5.2 14 8 14C10.8 14 13 13.1 13 12V4" stroke="#FFE082" stroke-width="1.2"/></svg>',
  python: '<svg viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="3" fill="#3776AB"/><path d="M8 2.5C5.5 2.5 5.5 3.5 5.5 3.5V5H8V5.5H4C2.5 5.5 2.5 7.5 2.5 7.5C2.5 8.8 3.5 8.8 3.5 8.8H4.5V7.5C4.5 6.4 5.4 5.5 6.5 5.5H8.5C9.6 5.5 10.5 4.6 10.5 3.5C10.5 2.5 9.5 2.5 8 2.5Z" fill="#FFD43B"/><circle cx="6.5" cy="3.5" r="0.6" fill="#3776AB"/><circle cx="9.5" cy="12.5" r="0.6" fill="#FFD43B"/></svg>',
  php: '<svg viewBox="0 0 16 16" fill="none"><ellipse cx="8" cy="8" rx="7" ry="4.5" fill="#777BB4"/><text x="8" y="10.5" fill="#fff" font-family="Segoe UI, sans-serif" font-size="7" font-weight="bold" text-anchor="middle">php</text></svg>',
  file: '<svg viewBox="0 0 16 16" fill="none"><path d="M3 2C3 1.45 3.45 1 4 1H10L13 4V14C13 14.55 12.55 15 12 15H4C3.45 15 3 14.55 3 14V2Z" fill="#90A4AE"/><path d="M10 1V4H13L10 1Z" fill="#CFD8DC"/></svg>'
};

function getFileIcon(filename) {
  const lower = (filename || '').toLowerCase();
  const ext = lower.split('.').pop();
  let svg = MATERIAL_ICONS.file;

  if (lower.startsWith('appsettings') && lower.endsWith('.json')) svg = MATERIAL_ICONS.config;
  else if (lower.endsWith('.component.ts') || lower.endsWith('.service.ts') || lower.endsWith('.module.ts') || lower.endsWith('.directive.ts')) svg = MATERIAL_ICONS.angular;
  else if (lower.endsWith('.tsx') || lower.endsWith('.jsx')) svg = MATERIAL_ICONS.react;
  else if (ext === 'cs') svg = MATERIAL_ICONS.cs;
  else if (ext === 'ts') svg = MATERIAL_ICONS.ts;
  else if (ext === 'js' || ext === 'mjs' || ext === 'cjs') svg = MATERIAL_ICONS.js;
  else if (ext === 'html' || ext === 'htm') svg = MATERIAL_ICONS.html;
  else if (ext === 'css') svg = MATERIAL_ICONS.css;
  else if (ext === 'scss' || ext === 'sass' || ext === 'less') svg = MATERIAL_ICONS.scss;
  else if (ext === 'json' || ext === 'json5') svg = MATERIAL_ICONS.json;
  else if (lower === '.gitignore' || lower === '.jwignore') svg = MATERIAL_ICONS.git;
  else if (lower.startsWith('.env') || ext === 'config' || ext === 'yml' || ext === 'yaml' || ext === 'xml') svg = MATERIAL_ICONS.config;
  else if (ext === 'md' || ext === 'markdown') svg = MATERIAL_ICONS.md;
  else if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp'].includes(ext)) svg = MATERIAL_ICONS.image;
  else if (['sql', 'db', 'sqlite'].includes(ext)) svg = MATERIAL_ICONS.sql;
  else if (ext === 'py') svg = MATERIAL_ICONS.python;
  else if (ext === 'php') svg = MATERIAL_ICONS.php;

  return '<span class="file-icon-svg">' + svg + '</span>';
}

function getFolderIcon(isCollapsed) {
  return '<span class="folder-icon-svg">' + (isCollapsed ? MATERIAL_ICONS.folder : MATERIAL_ICONS.folderOpen) + '</span>';
}

function menuAt(e, item, isDir = false) {
  e.preventDefault();
  e.stopPropagation();
  context.textContent = '';

  const options = isDir ? [
    ['Adicionar pasta ao .jwignore', () => send({ type: 'ignoreFolder', path: item.path })],
    ['Abrir .jwignore', () => send({ type: 'openIgnore' })],
    ['Copiar caminho', () => send({ type: 'copyPath', path: item.path })],
  ] : [
    ['Abrir comparação', () => send({ type: 'open', change: item.change || item })],
    ['Adicionar arquivo ao .jwignore', () => send({ type: 'ignoreFile', path: (item.change || item).path })],
    ['Adicionar pasta ao .jwignore', () => send({ type: 'ignoreFolder', path: (item.change || item).path })],
    ['Abrir .jwignore', () => send({ type: 'openIgnore' })],
    ['Copiar caminho', () => send({ type: 'copyPath', path: (item.change || item).path })],
  ];

  options.forEach(([label, action]) => {
    const el = document.createElement('div');
    el.className = 'menu-item';
    el.textContent = label;
    el.onclick = action;
    context.appendChild(el);
  });

  context.style.left = Math.min(e.clientX, innerWidth - 220) + 'px';
  context.style.top = Math.min(e.clientY, innerHeight - 140) + 'px';
  context.classList.add('open');
}

function buildTreeNodes(changesList) {
  const root = { name: '', path: '', children: new Map(), files: [] };

  for (const change of changesList) {
    const rawPath = String(change.path || '').replace(/\\\\/g, '/').replace(/^\\//, '');
    const parts = rawPath.split('/');
    const fileName = parts.pop();

    let curr = root;
    let accumulatedPath = '';
    for (const part of parts) {
      accumulatedPath = accumulatedPath ? accumulatedPath + '/' + part : part;
      if (!curr.children.has(part)) {
        curr.children.set(part, {
          name: part,
          path: accumulatedPath,
          children: new Map(),
          files: [],
        });
      }
      curr = curr.children.get(part);
    }

    curr.files.push({
      type: 'file',
      name: fileName,
      path: rawPath,
      change,
    });
  }

  function processNode(node, isRoot = false) {
    let subDirs = Array.from(node.children.values()).map((child) => processNode(child, false));
    let files = [...node.files].sort((a, b) => a.name.localeCompare(b.name));

    let displayName = node.name;
    let finalPath = node.path;

    if (!isRoot) {
      while (files.length === 0 && subDirs.length === 1) {
        const onlyChild = subDirs[0];
        displayName = displayName + ' \\\\ ' + onlyChild.name;
        finalPath = onlyChild.path;
        files = onlyChild.files;
        subDirs = onlyChild.subDirs;
      }
    }

    subDirs.sort((a, b) => a.name.localeCompare(b.name));
    const totalCount = files.length + subDirs.reduce((acc, d) => acc + d.changeCount, 0);

    return {
      type: 'dir',
      name: displayName,
      path: finalPath,
      subDirs,
      files,
      changeCount: totalCount,
      allChildren: [...subDirs, ...files],
    };
  }

  return processNode(root, true).allChildren;
}

function renderTree(nodes, container, depth = 0) {
  nodes.forEach((node) => {
    if (node.type === 'dir') {
      const isCollapsed = collapsedDirs.has(node.path);
      const folderWrap = document.createElement('div');
      folderWrap.className = 'folder-group';

      const folderRow = document.createElement('div');
      folderRow.className = 'tree-row folder-row';
      folderRow.dataset.dirpath = node.path;
      folderRow.style.paddingLeft = (depth * 14 + 8) + 'px';

      const twisty = document.createElement('span');
      twisty.className = 'folder-twisty';
      twisty.innerHTML = isCollapsed ? icon('chevronRight') : icon('chevronDown');
      folderRow.appendChild(twisty);

      const fIcon = document.createElement('span');
      fIcon.innerHTML = getFolderIcon(isCollapsed);
      folderRow.appendChild(fIcon.firstElementChild);

      const fName = document.createElement('span');
      fName.className = 'folder-name';
      fName.textContent = node.name;
      folderRow.appendChild(fName);

      const fBadge = document.createElement('span');
      fBadge.className = 'folder-badge';
      fBadge.textContent = node.changeCount;
      folderRow.appendChild(fBadge);

      const more = document.createElement('button');
      more.className = 'more-btn';
      more.innerHTML = icon('more');
      more.title = 'Ações da pasta';
      more.onclick = (e) => menuAt(e, node, true);
      folderRow.appendChild(more);

      const childrenContainer = document.createElement('div');
      childrenContainer.className = 'folder-children' + (isCollapsed ? ' collapsed' : '');

      folderRow.onclick = (e) => {
        e.stopPropagation();
        const currentIcon = folderRow.querySelector('.folder-icon-svg');
        if (collapsedDirs.has(node.path)) {
          collapsedDirs.delete(node.path);
          childrenContainer.classList.remove('collapsed');
          twisty.innerHTML = icon('chevronDown');
          if (currentIcon) currentIcon.outerHTML = getFolderIcon(false);
        } else {
          collapsedDirs.add(node.path);
          childrenContainer.classList.add('collapsed');
          twisty.innerHTML = icon('chevronRight');
          if (currentIcon) currentIcon.outerHTML = getFolderIcon(true);
        }
      };

      folderRow.oncontextmenu = (e) => menuAt(e, node, true);

      folderWrap.appendChild(folderRow);
      folderWrap.appendChild(childrenContainer);
      container.appendChild(folderWrap);

      renderTree(node.allChildren, childrenContainer, depth + 1);
    } else {
      const fileRow = document.createElement('div');
      fileRow.className = 'tree-row file-row' + (node.change.status === 'D' ? ' deleted' : '');
      fileRow.style.paddingLeft = (depth * 14 + 24) + 'px';

      fileRow.innerHTML = getFileIcon(node.name);

      const fName = document.createElement('span');
      fName.className = 'file-name';
      fName.textContent = node.name;
      fileRow.appendChild(fName);

      const fStatus = document.createElement('span');
      fStatus.className = 'file-status ' + (node.change.status || 'M');
      fStatus.textContent = node.change.status || 'M';
      fileRow.appendChild(fStatus);

      const more = document.createElement('button');
      more.className = 'more-btn';
      more.innerHTML = icon('more');
      more.title = 'Ações JW';
      more.onclick = (e) => menuAt(e, node, false);
      fileRow.appendChild(more);

      fileRow.onclick = () => send({ type: 'open', change: node.change });
      fileRow.oncontextmenu = (e) => menuAt(e, node, false);

      container.appendChild(fileRow);
    }
  });
}

function renderList(changesList, container) {
  changesList.forEach((c) => {
    const row = document.createElement('div');
    row.className = 'tree-row file-row' + (c.status === 'D' ? ' deleted' : '');
    row.style.paddingLeft = '12px';

    const parts = c.path.split('/');
    const name = parts.pop();
    const folder = parts.join('/');

    row.innerHTML = getFileIcon(name);

    const n = document.createElement('span');
    n.className = 'file-name';
    n.textContent = name;
    row.appendChild(n);

    if (folder) {
      const f = document.createElement('span');
      f.className = 'file-folder-desc';
      f.textContent = folder;
      row.appendChild(f);
    }

    const s = document.createElement('span');
    s.className = 'file-status ' + (c.status || 'M');
    s.textContent = c.status || 'M';
    row.appendChild(s);

    const more = document.createElement('button');
    more.className = 'more-btn';
    more.innerHTML = icon('more');
    more.title = 'Ações JW';
    more.onclick = (e) => menuAt(e, c, false);
    row.appendChild(more);

    row.onclick = () => send({ type: 'open', change: c });
    row.oncontextmenu = (e) => menuAt(e, c, false);

    container.appendChild(row);
  });
}

function render() {
  count.textContent = state.changes.length;
  changes.textContent = '';
  updateMainActionButton();

  const composerEl = document.querySelector('.composer');
  const sectionEl = document.querySelector('.section');

  if (!state.initialized) {
    if (composerEl) composerEl.style.display = 'none';
    if (sectionEl) sectionEl.style.display = 'block';
    const card = document.createElement('div');
    card.className = 'setup-cta-card';
    card.innerHTML =
      '<div class="setup-cta-badge">JW</div>' +
      '<div class="setup-cta-title">Configure seu projeto JW</div>' +
      '<div class="setup-cta-desc">Configure servidores SSH/FTP, pastas de deploy, PM2 e portas livres em uma tela visual guiada.</div>';

    const btnSetup = document.createElement('button');
    btnSetup.type = 'button';
    btnSetup.className = 'setup-cta-btn';
    btnSetup.style.display = 'flex';
    btnSetup.style.alignItems = 'center';
    btnSetup.style.justifyContent = 'center';
    btnSetup.style.gap = '6px';
    btnSetup.innerHTML = icon('settings') + ' Configurar Projeto JW';
    btnSetup.onclick = () => send({ type: 'command', command: 'jw.openSetupStudio' });
    card.appendChild(btnSetup);

    const btnServers = document.createElement('button');
    btnServers.type = 'button';
    btnServers.className = 'setup-cta-btn secondary';
    btnServers.style.display = 'flex';
    btnServers.style.alignItems = 'center';
    btnServers.style.justifyContent = 'center';
    btnServers.style.gap = '6px';
    btnServers.innerHTML = icon('server') + ' Gerenciar Servidores';
    btnServers.onclick = () => send({ type: 'command', command: 'jw.configureServers' });
    card.appendChild(btnServers);

    changes.appendChild(card);
    return;
  }
  if (composerEl) composerEl.style.display = '';
  if (sectionEl) sectionEl.style.display = '';
  if (state.error) {
    const el = document.createElement('div');
    el.className = 'error';
    el.textContent = state.error;
    changes.appendChild(el);
    return;
  }
  if (!state.changes.length) {
    const el = document.createElement('div');
    el.className = 'empty';
    el.textContent = 'Nenhuma alteração pendente.';
    changes.appendChild(el);
    return;
  }

  const container = document.createElement('div');
  container.className = 'tree-container';

  if (viewMode === 'tree') {
    const treeNodes = buildTreeNodes(state.changes);
    renderTree(treeNodes, container, 0);
  } else {
    renderList(state.changes, container);
  }

  changes.appendChild(container);
}

function renderEnvPills() {
  if (!state.servers || state.servers.length <= 1) {
    envBar.style.display = 'none';
    return;
  }
  envBar.style.display = 'flex';
  envPills.innerHTML = '';
  for (const s of state.servers) {
    const pill = document.createElement('div');
    const isActive = s === state.activeServer;
    pill.className = 'env-pill ' + (isActive ? 'active' : '');
    const count = (state.pendingByServer && state.pendingByServer[s] !== undefined) ? state.pendingByServer[s] : 0;
    pill.innerHTML = '<span>' + s + '</span><span class="env-badge">' + count + '</span>';
    pill.onclick = () => {
      send({ type: 'selectServer', server: s });
      state.activeServer = s;
      renderEnvPills();
      updateMainActionButton();
    };
    envPills.appendChild(pill);
  }
}

const STEP_ORDER = ['pre-deploy', 'connecting', 'pm2-stop', 'backup', 'uploading', 'post-deploy', 'pm2-start'];

function updateStepper(activeStage, text, percent) {
  deployProgress.style.display = 'block';
  if (text) progressText.textContent = text;
  if (percent !== null && percent !== undefined) {
    progressBar.style.width = Math.min(100, Math.max(0, percent)) + '%';
  }

  const activeIdx = STEP_ORDER.indexOf(activeStage);
  const steps = stepper.querySelectorAll('.step');
  steps.forEach((st) => {
    const sName = st.dataset.step;
    const sIdx = STEP_ORDER.indexOf(sName);
    const stepIconEl = st.querySelector('.step-icon');
    st.classList.remove('active', 'done');
    if (activeStage === 'done' || (activeIdx >= 0 && sIdx < activeIdx)) {
      st.classList.add('done');
      if (stepIconEl) stepIconEl.innerHTML = icon('check');
    } else if (sIdx === activeIdx) {
      st.classList.add('active');
      if (stepIconEl) stepIconEl.innerHTML = icon('circleDot');
    } else {
      if (stepIconEl) stepIconEl.innerHTML = icon('circle');
    }
  });
}

window.addEventListener('message', (e) => {
  const m = e.data;
  if (m.type === 'state') {
    state = m;
    renderEnvPills();
    render();
  }
  if (m.type === 'error') {
    state = { initialized: true, changes: m.changes || [], error: m.message, servers: state.servers, activeServer: state.activeServer };
    render();
  }
  if (m.type === 'busy') app.classList.toggle('busy', m.value);
  if (m.type === 'clearMessage') {
    input.value = '';
    autoGrow();
  }
  if (m.type === 'deployStarted') {
    deployProgress.style.display = 'block';
    progressBar.style.width = '5%';
    updateStepper('connecting', m.title || 'Iniciando operação...', 5);
    app.classList.add('busy');
  }
  if (m.type === 'deployProgress') {
    updateStepper(m.stage, m.text, m.percent);
  }
  if (m.type === 'deployFinished') {
    app.classList.remove('busy');
    if (m.success) {
      updateStepper('done', 'Operação concluída com sucesso!', 100);
      setTimeout(() => {
        deployProgress.style.display = 'none';
      }, 4000);
    } else {
      progressText.textContent = 'Falha: ' + (m.error || 'Erro na operação');
      progressBar.style.background = 'var(--vscode-errorForeground, #f48771)';
    }
  }
  if (m.type === 'history') {
    commitHistory = m.history || [];
  }
});

send({ type: 'ready' });
</script>
</body>
</html>`;
  }
}

module.exports = {
  JwPanelProvider,
  addIgnorePattern,
  buildChangeTree,
  folderPattern,
  ignorePatternMatches,
  isIgnoredPath,
  normalizeItemPath,
};
