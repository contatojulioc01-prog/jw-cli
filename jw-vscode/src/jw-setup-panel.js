const crypto = require('crypto');
const path = require('path');
const { SVG_ICONS, uiIcon } = require('./jw-icons');
const {
  deleteGlobalServer,
  detectWorkspaceMetadata,
  listGlobalServersForUi,
  parseCliJsonOutput,
  readExistingProjectConfig,
  saveProjectConfig,
  upsertGlobalServer,
} = require('./jw-setup-service');

class JwSetupStudioPanel {
  constructor(vscode, runner, getRoot, onProjectSaved) {
    this.vscode = vscode;
    this.runner = runner;
    this.getRoot = getRoot;
    this.onProjectSaved = onProjectSaved;
    this.panel = null;
    this.initialTab = 'project';
  }

  open(tab = 'project') {
    this.initialTab = tab === 'servers' ? 'servers' : 'project';
    if (this.panel) {
      this.panel.reveal(this.vscode.ViewColumn.Active);
      this.postBootstrap(this.initialTab);
      return this.panel;
    }

    const panel = this.vscode.window.createWebviewPanel(
      'jwSetupStudio',
      'JW Deploy · Configuração Visual',
      this.vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      }
    );

    this.panel = panel;
    panel.webview.html = this.html();
    panel.onDidDispose(() => {
      this.panel = null;
    });
    panel.webview.onDidReceiveMessage((message) => {
      void this.handleMessage(message);
    });
    return panel;
  }

  post(message) {
    if (this.panel && this.panel.webview) {
      this.panel.webview.postMessage(message);
    }
  }

  postBootstrap(activeTab) {
    const rootPath = this.getRoot();
    const servers = listGlobalServersForUi();
    const existingConfig = readExistingProjectConfig(rootPath);
    const metadata = detectWorkspaceMetadata(rootPath);
    this.post({
      type: 'bootstrap',
      activeTab: activeTab || this.initialTab,
      hasWorkspace: Boolean(rootPath),
      workspacePath: rootPath || '',
      workspaceName: rootPath ? path.basename(rootPath) : 'Sem pasta aberta',
      servers,
      existingConfig: existingConfig && !existingConfig.__error ? existingConfig : null,
      configError: existingConfig && existingConfig.__error ? existingConfig.__error : null,
      metadata,
    });
  }

  async handleMessage(message) {
    if (!message || typeof message !== 'object') return;

    if (message.type === 'ready' || message.type === 'reload') {
      this.postBootstrap(message.activeTab);
      return;
    }

    if (message.type === 'saveServer') {
      try {
        const saved = upsertGlobalServer(message.server);
        const servers = listGlobalServersForUi();
        this.post({
          type: 'serverSaved',
          ok: true,
          server: saved,
          servers,
        });
        if (typeof this.onProjectSaved === 'function') this.onProjectSaved();
      } catch (error) {
        this.post({
          type: 'serverSaved',
          ok: false,
          error: error.message,
        });
      }
      return;
    }

    if (message.type === 'deleteServer') {
      try {
        const servers = deleteGlobalServer(message.serverName);
        this.post({
          type: 'serverDeleted',
          ok: true,
          serverName: message.serverName,
          servers,
        });
        if (typeof this.onProjectSaved === 'function') this.onProjectSaved();
      } catch (error) {
        this.post({
          type: 'serverDeleted',
          ok: false,
          serverName: message.serverName,
          error: error.message,
        });
      }
      return;
    }

    if (message.type === 'testServer') {
      const serverName = String(message.serverName || '').trim();
      const remotePath = String(message.remotePath || '').trim();
      try {
        const args = ['config', 'test-connection', '--server', serverName, '--json'];
        if (remotePath) args.push('--remote-path', remotePath);
        const raw = await this.runner.capture(args, { cwd: this.getRoot() || process.cwd() });
        const result = parseCliJsonOutput(raw) || { ok: true };
        this.post({
          type: 'testServerResult',
          serverName,
          ok: true,
          result,
        });
      } catch (error) {
        this.post({
          type: 'testServerResult',
          serverName,
          ok: false,
          error: error.message,
        });
      }
      return;
    }

    if (message.type === 'listPm2') {
      const serverName = String(message.serverName || '').trim();
      try {
        const raw = await this.runner.capture(['pm2', 'status', '--server', serverName, '--json'], {
          cwd: this.getRoot() || process.cwd(),
        });
        const result = parseCliJsonOutput(raw) || { processes: [] };
        this.post({
          type: 'listPm2Result',
          serverName,
          ok: true,
          processes: Array.isArray(result.processes) ? result.processes : [],
        });
      } catch (error) {
        this.post({
          type: 'listPm2Result',
          serverName,
          ok: false,
          error: error.message,
        });
      }
      return;
    }

    if (message.type === 'checkPorts') {
      const serverName = String(message.serverName || '').trim();
      const startPort = String(message.startPort || '5000').trim();
      try {
        const raw = await this.runner.capture(['port', '--server', serverName, '--start', startPort, '--json'], {
          cwd: this.getRoot() || process.cwd(),
        });
        const result = parseCliJsonOutput(raw) || { freePorts: [], usedPorts: [] };
        this.post({
          type: 'checkPortsResult',
          serverName,
          ok: true,
          freePorts: Array.isArray(result.freePorts) ? result.freePorts : [],
          usedPorts: Array.isArray(result.usedPorts) ? result.usedPorts : [],
        });
      } catch (error) {
        this.post({
          type: 'checkPortsResult',
          serverName,
          ok: false,
          error: error.message,
        });
      }
      return;
    }

    if (message.type === 'openFirewallPort') {
      const serverName = String(message.serverName || '').trim();
      const port = String(message.port || '').trim();
      try {
        const raw = await this.runner.capture(['port', '--server', serverName, '--open', port, '--json'], {
          cwd: this.getRoot() || process.cwd(),
        });
        const result = parseCliJsonOutput(raw) || { ok: true, openedPort: Number(port) };
        this.post({
          type: 'openFirewallPortResult',
          serverName,
          port,
          ok: true,
          result,
        });
      } catch (error) {
        this.post({
          type: 'openFirewallPortResult',
          serverName,
          port,
          ok: false,
          error: error.message,
        });
      }
      return;
    }

    if (message.type === 'saveProject') {
      try {
        const rootPath = this.getRoot();
        const saved = saveProjectConfig(rootPath, message.config);
        if (typeof this.onProjectSaved === 'function') this.onProjectSaved();
        this.vscode.window.showInformationMessage('JW Deploy: Configuração (.jw) salva com sucesso!');
        this.post({
          type: 'projectSaved',
          ok: true,
          config: saved,
        });
      } catch (error) {
        this.post({
          type: 'projectSaved',
          ok: false,
          error: error.message,
        });
      }
      return;
    }

    if (message.type === 'openClassicTerminal') {
      const cmd = message.command === 'config' ? ['config'] : ['init'];
      this.runner.openTerminal(cmd);
      return;
    }

    if (message.type === 'triggerFirstDeploy') {
      await this.vscode.commands.executeCommand('jw.scm.commitAndPush');
      return;
    }

    if (message.type === 'close') {
      if (this.panel) this.panel.dispose();
    }
  }

  dispose() {
    if (this.panel) {
      this.panel.dispose();
      this.panel = null;
    }
  }

  html() {
    const nonce = crypto.randomBytes(16).toString('hex');
    return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>JW Deploy · Configuração Visual</title>
<style>
:root {
  --bg: var(--vscode-editor-background, #1e1e1e);
  --surface: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 92%, var(--vscode-editor-background, #1e1e1e));
  --surface-elevated: var(--vscode-sideBar-background, #252526);
  --border: var(--vscode-panel-border, rgba(128,128,128,0.22));
  --border-strong: var(--vscode-contrastBorder, rgba(128,128,128,0.36));
  --text: var(--vscode-foreground, #cccccc);
  --muted: var(--vscode-descriptionForeground, #999999);
  --input-bg: var(--vscode-input-background, #3c3c3c);
  --input-fg: var(--vscode-input-foreground, #cccccc);
  --input-border: var(--vscode-input-border, rgba(128,128,128,0.35));
  --accent: var(--vscode-button-background, #0e639c);
  --accent-hover: var(--vscode-button-hoverBackground, #1177bb);
  --accent-fg: var(--vscode-button-foreground, #ffffff);
  --focus: var(--vscode-focusBorder, #007fd4);
  --success: #22c55e;
  --warning: #f59e0b;
  --danger: #ef4444;
  --info: #38bdf8;
  --radius: 12px;
  --radius-sm: 8px;
}

* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font: 13px/1.5 var(--vscode-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
}

.page {
  max-width: 980px;
  margin: 0 auto;
  padding: 24px 24px 104px;
}

/* Header Hero */
.hero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px;
  border-radius: 14px;
  background: linear-gradient(135deg,
    color-mix(in srgb, var(--accent) 18%, var(--surface)) 0%,
    var(--surface) 60%,
    color-mix(in srgb, var(--info) 10%, var(--surface)) 100%);
  border: 1px solid var(--border);
  margin-bottom: 20px;
}

.hero-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 260px;
}

.hero-badge {
  width: 46px;
  height: 46px;
  border-radius: 12px;
  background: linear-gradient(135deg, #2563eb, #0ea5e9);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 18px;
  letter-spacing: -0.5px;
  box-shadow: 0 6px 18px rgba(14, 165, 233, 0.25);
  flex-shrink: 0;
}

.hero-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.2px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.hero-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
  word-break: break-all;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid transparent;
}
.pill-success {
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
  border-color: color-mix(in srgb, var(--success) 35%, transparent);
}
.pill-warning {
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 35%, transparent);
}
.pill-info {
  background: color-mix(in srgb, var(--info) 16%, transparent);
  color: var(--info);
  border-color: color-mix(in srgb, var(--info) 35%, transparent);
}
.pill-danger {
  background: color-mix(in srgb, var(--danger) 16%, transparent);
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 35%, transparent);
}
.pill-neutral {
  background: color-mix(in srgb, var(--text) 8%, transparent);
  color: var(--muted);
  border-color: var(--border);
}

/* Main Tabs */
.tabs {
  display: inline-flex;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 4px;
  gap: 4px;
}

.tab-btn {
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-weight: 600;
  font-size: 12.5px;
  padding: 7px 14px;
  border-radius: 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  transition: all 0.16s ease;
}
.tab-btn:hover { color: var(--text); background: color-mix(in srgb, var(--text) 6%, transparent); }
.tab-btn.active {
  background: var(--accent);
  color: var(--accent-fg);
  box-shadow: 0 2px 8px rgba(0,0,0,0.18);
}

/* Cards */
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 18px 20px;
  margin-bottom: 16px;
}

.card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.card-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.step-badge {
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 20%, transparent);
  color: var(--info);
  border: 1px solid color-mix(in srgb, var(--info) 30%, transparent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 12px;
  flex-shrink: 0;
}

.card-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 700;
}

.card-desc {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}

/* Detection & Preset Banner */
.detect-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--info) 9%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--info) 28%, var(--border));
  margin-bottom: 16px;
}
.detect-info {
  display: flex;
  align-items: center;
  gap: 10px;
}
.detect-icon {
  font-size: 20px;
}
.detect-title {
  font-weight: 700;
  font-size: 13px;
}
.detect-sub {
  font-size: 12px;
  color: var(--muted);
}
.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.preset-chip {
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 5px 11px;
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.14s ease;
}
.preset-chip:hover {
  border-color: var(--focus);
  color: var(--info);
  transform: translateY(-1px);
}
.preset-chip.active {
  background: color-mix(in srgb, var(--accent) 24%, var(--bg));
  border-color: var(--focus);
  color: #fff;
}

/* Grid & Inputs */
.grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
@media (max-width: 720px) {
  .grid-2, .grid-3 { grid-template-columns: 1fr; }
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.field label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.field-hint {
  font-size: 11px;
  color: var(--muted);
  font-weight: 400;
}

input[type="text"],
input[type="number"],
input[type="password"],
select,
textarea {
  width: 100%;
  background: var(--input-bg);
  color: var(--input-fg);
  border: 1px solid var(--input-border);
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  font: inherit;
  font-size: 13px;
  outline: none;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
input:focus, select:focus, textarea:focus {
  border-color: var(--focus);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--focus) 24%, transparent);
}
input.mono, textarea.mono {
  font-family: var(--vscode-editor-font-family, Consolas, 'Courier New', monospace);
  font-size: 12.5px;
}

.input-with-btn {
  display: flex;
  gap: 6px;
  align-items: center;
}
.input-with-btn input { flex: 1; }

/* Buttons */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.14s ease;
  white-space: nowrap;
}
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn-primary {
  background: var(--accent);
  color: var(--accent-fg);
}
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
.btn-secondary {
  background: color-mix(in srgb, var(--text) 9%, transparent);
  color: var(--text);
  border-color: var(--border);
}
.btn-secondary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--text) 15%, transparent);
  border-color: var(--border-strong);
}
.btn-ghost {
  background: transparent;
  color: var(--muted);
  border-color: transparent;
}
.btn-ghost:hover:not(:disabled) {
  color: var(--text);
  background: color-mix(in srgb, var(--text) 8%, transparent);
}
.btn-success {
  background: #16a34a;
  color: #fff;
}
.btn-success:hover:not(:disabled) { background: #15803d; }
.btn-danger {
  background: color-mix(in srgb, var(--danger) 15%, transparent);
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 35%, transparent);
}
.btn-danger:hover:not(:disabled) {
  background: var(--danger);
  color: #fff;
}
.btn-sm { padding: 5px 10px; font-size: 11.5px; }

/* Server Selectable Grid */
.server-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(265px, 1fr));
  gap: 12px;
}

.server-card {
  position: relative;
  border: 1.5px solid var(--border);
  background: var(--bg);
  border-radius: 10px;
  padding: 13px 14px;
  transition: all 0.15s ease;
  cursor: pointer;
}
.server-card:hover {
  border-color: color-mix(in srgb, var(--focus) 65%, var(--border));
}
.server-card.selected {
  border-color: var(--focus);
  background: color-mix(in srgb, var(--focus) 9%, var(--bg));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--focus) 35%, transparent);
}
.server-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.server-card-name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  font-size: 14px;
}
.check-box {
  width: 18px;
  height: 18px;
  border-radius: 5px;
  border: 1.5px solid var(--border-strong);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  color: #fff;
  background: transparent;
  flex-shrink: 0;
}
.server-card.selected .check-box {
  background: var(--focus);
  border-color: var(--focus);
}
.server-meta {
  font-size: 12px;
  color: var(--muted);
  font-family: var(--vscode-editor-font-family, monospace);
  margin-bottom: 10px;
  word-break: break-all;
}
.server-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

/* Folder chips */
.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.folder-chip {
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--muted);
  font-size: 11.5px;
  padding: 3px 9px;
  border-radius: 6px;
  cursor: pointer;
  font-family: var(--vscode-editor-font-family, monospace);
  transition: all 0.12s ease;
}
.folder-chip:hover { border-color: var(--focus); color: var(--text); }
.folder-chip.active {
  background: color-mix(in srgb, var(--focus) 18%, var(--bg));
  border-color: var(--focus);
  color: var(--text);
  font-weight: 600;
}

/* Remote path preview */
.remote-path-row {
  display: grid;
  grid-template-columns: 160px 1fr;
  gap: 10px;
  align-items: start;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  border: 1px solid var(--border);
  margin-top: 8px;
}
@media (max-width: 640px) {
  .remote-path-row { grid-template-columns: 1fr; }
}
.path-preview {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--info);
  font-family: var(--vscode-editor-font-family, monospace);
  word-break: break-all;
}

/* PM2 Panel per server */
.pm2-server-box {
  border: 1px solid var(--border);
  background: var(--bg);
  border-radius: 10px;
  padding: 14px 16px;
  margin-bottom: 14px;
}
.pm2-server-box:last-child { margin-bottom: 0; }
.pm2-server-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding-bottom: 10px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--border);
}

.mode-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
@media (max-width: 720px) {
  .mode-cards { grid-template-columns: 1fr; }
}
.mode-card {
  border: 1.5px solid var(--border);
  border-radius: 9px;
  padding: 11px 12px;
  cursor: pointer;
  background: var(--surface);
  transition: all 0.14s ease;
}
.mode-card:hover { border-color: color-mix(in srgb, var(--focus) 60%, var(--border)); }
.mode-card.active {
  border-color: var(--focus);
  background: color-mix(in srgb, var(--focus) 11%, var(--surface));
}
.mode-card-title {
  font-weight: 700;
  font-size: 12.5px;
  margin-bottom: 3px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.mode-card-desc {
  font-size: 11.5px;
  color: var(--muted);
  line-height: 1.35;
}

/* PM2 live process list */
.pm2-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;
  margin-top: 10px;
}
.pm2-proc-card {
  border: 1px solid var(--border);
  background: var(--surface);
  border-radius: 8px;
  padding: 9px 11px;
  cursor: pointer;
  transition: all 0.14s ease;
}
.pm2-proc-card:hover { border-color: var(--focus); }
.pm2-proc-card.selected {
  border-color: var(--success);
  background: color-mix(in srgb, var(--success) 10%, var(--surface));
}
.pm2-proc-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-weight: 700;
  font-size: 12.5px;
}
.pm2-proc-meta {
  font-size: 11px;
  color: var(--muted);
  margin-top: 4px;
}

/* Command Preview Box */
.cmd-preview {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, #000 30%, var(--surface));
  border: 1px solid var(--border);
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
  font-size: 12px;
  color: #7dd3fc;
  word-break: break-all;
}

/* Ports & Firewall Subpanel */
.ports-panel {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--border);
}
.ports-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.port-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.port-chip {
  border: 1px solid color-mix(in srgb, var(--success) 40%, transparent);
  background: color-mix(in srgb, var(--success) 12%, transparent);
  color: var(--success);
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: 12px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
}
.port-chip:hover {
  background: color-mix(in srgb, var(--success) 24%, transparent);
}

/* Toggle Switch */
.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  border: 1px solid var(--border);
}
.switch {
  position: relative;
  display: inline-block;
  width: 38px;
  height: 22px;
  flex-shrink: 0;
}
.switch input { opacity: 0; width: 0; height: 0; }
.slider {
  position: absolute;
  cursor: pointer;
  inset: 0;
  background: color-mix(in srgb, var(--text) 22%, transparent);
  border-radius: 999px;
  transition: 0.18s;
}
.slider:before {
  content: '';
  position: absolute;
  height: 16px;
  width: 16px;
  left: 3px;
  bottom: 3px;
  background: #fff;
  border-radius: 50%;
  transition: 0.18s;
}
.switch input:checked + .slider { background: var(--accent); }
.switch input:checked + .slider:before { transform: translateX(16px); }

/* JSON Preview */
details.json-preview {
  margin-top: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
details.json-preview summary {
  cursor: pointer;
  padding: 9px 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  user-select: none;
}
details.json-preview pre {
  margin: 0;
  padding: 12px;
  border-top: 1px solid var(--border);
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
  font-size: 12px;
  overflow-x: auto;
  color: var(--text);
}

/* Empty & Alert boxes */
.alert {
  padding: 11px 14px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.alert-success {
  background: color-mix(in srgb, var(--success) 13%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--success) 40%, transparent);
  color: var(--text);
}
.alert-danger {
  background: color-mix(in srgb, var(--danger) 13%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
  color: #fca5a5;
}
.alert-warning {
  background: color-mix(in srgb, var(--warning) 13%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
  color: var(--text);
}

/* Sticky Footer */
.sticky-footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  background: color-mix(in srgb, var(--surface-elevated) 95%, transparent);
  backdrop-filter: blur(8px);
  border-top: 1px solid var(--border);
  padding: 12px 24px;
  z-index: 40;
}
.sticky-footer-inner {
  max-width: 980px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* Spinner */
.spinner {
  width: 13px;
  height: 13px;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  display: inline-block;
  animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* Toast */
.toast {
  position: fixed;
  top: 18px;
  right: 20px;
  z-index: 100;
  max-width: 380px;
  padding: 11px 15px;
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 600;
  box-shadow: 0 10px 28px rgba(0,0,0,0.35);
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  display: none;
  animation: fadeIn 0.18s ease;
}
.toast.show { display: flex; align-items: center; gap: 8px; }
.toast.success { border-color: var(--success); color: var(--success); }
.toast.error { border-color: var(--danger); color: #fca5a5; }
@keyframes fadeIn { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }

.hidden { display: none !important; }
.mt-8 { margin-top: 8px; }
.mt-12 { margin-top: 12px; }
.text-muted { color: var(--muted); font-size: 12px; }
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
.detect-icon .ui-svg {
  width: 20px;
  height: 20px;
  color: var(--info);
}
.step-badge .ui-svg {
  width: 14px;
  height: 14px;
}
</style>
</head>
<body>
<div id="toast" class="toast"></div>

<div class="page">
  <div class="hero">
    <div class="hero-left">
      <div class="hero-badge">JW</div>
      <div>
        <h1 class="hero-title">
          <span id="workspaceName">JW Deploy Studio</span>
          <span id="statusPill" class="pill pill-warning">Não inicializado</span>
        </h1>
        <p id="workspacePath" class="hero-sub">Carregando projeto...</p>
      </div>
    </div>
    <div class="tabs">
      <button type="button" id="tabProject" class="tab-btn active">${uiIcon('rocket')} Configurar Projeto (.jw)</button>
      <button type="button" id="tabServers" class="tab-btn">${uiIcon('server')} Servidores Globais</button>
    </div>
  </div>

  <div id="savedBanner" class="alert alert-success hidden">
    <div>
      <strong>Configuração salva com sucesso!</strong>
      <div class="text-muted">Os arquivos <code>.jw</code>, <code>.jwignore</code> e <code>.jwdata/state.json</code> estão prontos para uso.</div>
    </div>
    <div style="display:flex;gap:8px;">
      <button type="button" id="btnFirstDeploy" class="btn btn-success btn-sm">${uiIcon('cloudUpload')} Fazer 1º Commit &amp; Deploy</button>
      <button type="button" id="btnCloseSaved" class="btn btn-secondary btn-sm">Fechar</button>
    </div>
  </div>

  <div id="noWorkspaceAlert" class="alert alert-warning hidden">
    <span>Nenhuma pasta de projeto está aberta no VS Code. Você ainda pode cadastrar e testar seus <strong>Servidores Globais</strong> abaixo.</span>
  </div>

  <!-- ================= TAB 1: PROJETO ================= -->
  <div id="viewProject">
    <div class="detect-banner">
      <div class="detect-info">
        <span class="detect-icon">${uiIcon('sparkles')}</span>
        <div>
          <div id="detectTitle" class="detect-title">Analisando projeto...</div>
          <div class="detect-sub">Aplique um preset com 1 clique para preencher PM2 e comandos automaticamente</div>
        </div>
      </div>
      <div class="preset-row">
        <button type="button" class="preset-chip" data-preset="node">Node.js</button>
        <button type="button" class="preset-chip" data-preset="ecosystem">PM2 Ecosystem</button>
        <button type="button" class="preset-chip" data-preset="dotnet">ASP.NET Core</button>
        <button type="button" class="preset-chip" data-preset="static">Estático / Sem PM2</button>
      </div>
    </div>

    <!-- Passo 1: Servidores -->
    <div class="card">
      <div class="card-header">
        <div class="card-title-wrap">
          <span class="step-badge">1</span>
          <div>
            <h2 class="card-title">Servidores de Destino</h2>
            <p class="card-desc">Marque um ou mais servidores onde este projeto será publicado e teste a conexão antes de salvar.</p>
          </div>
        </div>
        <button type="button" id="btnGoToAddServer" class="btn btn-secondary btn-sm">+ Novo Servidor</button>
      </div>
      <div id="projectServersGrid" class="server-grid"></div>
      <div id="noServersEmpty" class="alert alert-warning hidden" style="margin-bottom:0;">
        <span>Nenhum servidor cadastrado ainda. Cadastre seu servidor SSH ou FTP primeiro.</span>
        <button type="button" id="btnEmptyAddServer" class="btn btn-primary btn-sm">+ Cadastrar Servidor</button>
      </div>
    </div>

    <!-- Passo 2: Pastas & Backup -->
    <div class="card">
      <div class="card-header">
        <div class="card-title-wrap">
          <span class="step-badge">2</span>
          <div>
            <h2 class="card-title">Pastas de Publicação &amp; Backup</h2>
            <p class="card-desc">Defina o que será enviado do seu computador e onde os arquivos ficarão no servidor.</p>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="inputDeployPath">
            Pastas locais para envio (deployPath)
            <span class="field-hint">Separe por vírgula</span>
          </label>
          <input type="text" id="inputDeployPath" class="mono" placeholder="Ex.: dist ou backend, public">
          <div id="folderChips" class="chip-list"></div>
        </div>

        <div class="field">
          <label for="inputDeployFolder">
            Nome da pasta do projeto no servidor
            <span class="field-hint">Sem barras</span>
          </label>
          <input type="text" id="inputDeployFolder" class="mono" placeholder="Ex.: minha-api">
        </div>

        <div class="field">
          <label for="inputIdentity">Nome de quem publica (auditoria)</label>
          <input type="text" id="inputIdentity" placeholder="Ex.: Julio">
        </div>

        <div class="field">
          <label for="inputManifest">Arquivo de manifesto remoto</label>
          <input type="text" id="inputManifest" class="mono" value="jw-deploys.json">
        </div>
      </div>

      <div id="remotePathsContainer" class="mt-12"></div>

      <div class="mt-12 grid-2">
        <div class="toggle-row">
          <div>
            <div style="font-weight:600;">Backup automático antes do push</div>
            <div class="text-muted">Compacta em <code>tar.gz</code> para rollback rápido</div>
          </div>
          <label class="switch">
            <input type="checkbox" id="toggleBackup" checked>
            <span class="slider"></span>
          </label>
        </div>

        <div id="backupFolderField" class="field">
          <label for="inputBackupFolder">Pasta de backups no servidor</label>
          <input type="text" id="inputBackupFolder" class="mono" value="BKP" placeholder="Ex.: BKP ou BKS/BKP-App">
        </div>
      </div>
    </div>

    <!-- Passo 3: PM2 & Portas -->
    <div class="card">
      <div class="card-header">
        <div class="card-title-wrap">
          <span class="step-badge">3</span>
          <div>
            <h2 class="card-title">Gerenciamento PM2, Portas &amp; Firewall</h2>
            <p class="card-desc">Escolha um processo PM2 existente no servidor ou deixe o JW criá-lo automaticamente no 1º deploy.</p>
          </div>
        </div>
      </div>
      <div id="pm2ServersContainer"></div>
    </div>

    <!-- Passo 4: Comandos & Prévia -->
    <div class="card">
      <div class="card-header">
        <div class="card-title-wrap">
          <span class="step-badge">4</span>
          <div>
            <h2 class="card-title">Comandos Pré/Pós-Deploy &amp; Prévia do <code>.jw</code></h2>
            <p class="card-desc">Automatize builds locais antes do envio e comandos remotos após a transferência.</p>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="inputPreDeploy">Comando local antes do deploy (opcional)</label>
          <input type="text" id="inputPreDeploy" class="mono" placeholder="Ex.: npm run build">
          <div class="chip-list">
            <button type="button" class="folder-chip" data-pre="npm run build">npm run build</button>
            <button type="button" class="folder-chip" data-pre="dotnet publish -c Release -o publish">dotnet publish</button>
            <button type="button" class="folder-chip" data-pre="">Limpar</button>
          </div>
        </div>

        <div class="field">
          <label for="inputPostCustom">Comando remoto extra após deploy (opcional)</label>
          <input type="text" id="inputPostCustom" class="mono" placeholder="Ex.: npx prisma migrate deploy">
          <div class="mt-8">
            <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-weight:500;">
              <input type="checkbox" id="checkNpmInstall">
              Executar <code>npm i</code> no servidor após o deploy
            </label>
          </div>
        </div>
      </div>

      <details class="json-preview">
        <summary style="display:flex;align-items:center;gap:6px;">${uiIcon('eye')} Ver prévia do arquivo <code>.jw</code> gerado em tempo real</summary>
        <pre id="jsonPreview">{}</pre>
      </details>
    </div>
  </div>

  <!-- ================= TAB 2: SERVIDORES GLOBAIS ================= -->
  <div id="viewServers" class="hidden">
    <div class="card">
      <div class="card-header">
        <div class="card-title-wrap">
          <span class="step-badge">${uiIcon('server')}</span>
          <div>
            <h2 class="card-title">Servidores Cadastrados Globalmente</h2>
            <p class="card-desc">Salvos com segurança no perfil do usuário e compartilhados entre todos os seus projetos.</p>
          </div>
        </div>
        <button type="button" id="btnNewGlobalServer" class="btn btn-primary btn-sm">+ Adicionar Servidor</button>
      </div>
      <div id="globalServersList" class="server-grid"></div>
      <div id="globalServersEmpty" class="text-muted hidden" style="padding:12px 0;">
        Nenhum servidor global cadastrado. Preencha o formulário abaixo para adicionar o primeiro.
      </div>
    </div>

    <div class="card" id="serverFormCard">
      <div class="card-header">
        <div class="card-title-wrap">
          <span class="step-badge">${uiIcon('edit')}</span>
          <div>
            <h2 id="serverFormTitle" class="card-title">Adicionar Novo Servidor</h2>
            <p class="card-desc">Configure credenciais SSH ou FTP para usar em qualquer projeto JW.</p>
          </div>
        </div>
        <button type="button" id="btnCancelEditServer" class="btn btn-ghost btn-sm hidden">Cancelar edição</button>
      </div>

      <div id="serverFormError" class="alert alert-danger hidden"></div>

      <div class="grid-3">
        <div class="field">
          <label for="srvName">Nome identificador</label>
          <input type="text" id="srvName" placeholder="Ex.: DEV, HML, PROD">
        </div>

        <div class="field">
          <label for="srvProtocol">Protocolo</label>
          <select id="srvProtocol">
            <option value="ssh">SSH / SFTP (Recomendado)</option>
            <option value="ftp">FTP</option>
          </select>
        </div>

        <div class="field">
          <label for="srvOs">Sistema Operacional</label>
          <select id="srvOs">
            <option value="linux">Linux</option>
            <option value="windows">Windows Server</option>
          </select>
        </div>
      </div>

      <div class="grid-3 mt-12">
        <div class="field">
          <label for="srvHost">Host / Endereço IP</label>
          <input type="text" id="srvHost" class="mono" placeholder="Ex.: 192.168.1.100">
        </div>

        <div class="field">
          <label for="srvPort">Porta</label>
          <input type="number" id="srvPort" value="22" min="1" max="65535">
        </div>

        <div class="field">
          <label for="srvUser">Usuário</label>
          <input type="text" id="srvUser" placeholder="Ex.: root ou administrador">
        </div>
      </div>

      <div class="grid-2 mt-12">
        <div class="field" id="srvAuthTypeWrap">
          <label for="srvAuthType">Método de Autenticação</label>
          <select id="srvAuthType">
            <option value="password">Senha</option>
            <option value="key">Chave Privada SSH (.pem / id_rsa)</option>
          </select>
        </div>

        <div class="field" id="srvPasswordWrap">
          <label for="srvPassword">
            Senha
            <span id="srvPasswordHint" class="field-hint"></span>
          </label>
          <div class="input-with-btn">
            <input type="password" id="srvPassword" placeholder="Digite a senha do servidor">
            <button type="button" id="btnTogglePwd" class="btn btn-secondary btn-sm" title="Mostrar/ocultar senha">${uiIcon('eye')}</button>
          </div>
        </div>

        <div class="field hidden" id="srvKeyWrap">
          <label for="srvKeyPath">Caminho da chave privada</label>
          <input type="text" id="srvKeyPath" class="mono" value="~/.ssh/id_rsa" placeholder="~/.ssh/id_rsa">
        </div>
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">
        <button type="button" id="btnSaveServer" class="btn btn-primary">${uiIcon('save')} Salvar Servidor</button>
      </div>
    </div>
  </div>
</div>

<!-- Sticky Footer (Project Tab) -->
<div id="projectFooter" class="sticky-footer">
  <div class="sticky-footer-inner">
    <div id="validationSummary" class="pill pill-neutral">Verificando...</div>
    <div class="footer-actions">
      <button type="button" id="btnOpenTerminalInit" class="btn btn-ghost btn-sm" title="Abrir assistente clássico no terminal">${uiIcon('terminal')} Terminal</button>
      <button type="button" id="btnClosePanel" class="btn btn-secondary">Cancelar</button>
      <button type="button" id="btnSaveProject" class="btn btn-primary">${uiIcon('save')} Salvar Configuração (.jw)</button>
    </div>
  </div>
</div>

<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const UI_ICONS = ${JSON.stringify(SVG_ICONS)};
function icon(name) {
  return UI_ICONS[name] ? '<span class="ui-svg" aria-hidden="true">' + UI_ICONS[name] + '</span>' : '';
}

let appState = {
  activeTab: 'project',
  hasWorkspace: false,
  workspacePath: '',
  workspaceName: '',
  servers: [],
  metadata: {},
  selectedServers: [],
  remoteByServer: {},
  pm2ByServer: {},
  testStatus: {},
  pm2ProcessesByServer: {},
  pm2LoadingByServer: {},
  portsByServer: {},
  portsLoadingByServer: {},
  firewallLoadingByServer: {},
  editingServerOriginalName: null,
  confirmDeleteServer: null,
};

const $ = (id) => document.getElementById(id);

function showToast(message, type = 'success') {
  const el = $('toast');
  el.innerHTML = icon(type === 'success' ? 'check' : 'close') + '<span>' + escapeHtml(message) + '</span>';
  el.className = 'toast show ' + type;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.className = 'toast';
  }, 4200);
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSlug(value, fallback = 'minha-app') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function findServer(name) {
  return appState.servers.find((s) => s.name.toLowerCase() === String(name || '').toLowerCase());
}

function normalizeServerName(name) {
  const found = findServer(name);
  return found ? found.name : name;
}

function defaultRemotePathFor(server) {
  if (!server) return '/home/deploys';
  return server.os === 'windows' ? 'C:/server' : '/home/deploys';
}

function defaultPm2StateFor(server) {
  const meta = appState.metadata || {};
  const procName = sanitizeSlug($('inputDeployFolder')?.value || meta.projectName || 'minha-app');
  const osKey = (server && server.os === 'windows') ? 'windows' : 'linux';
  const suggested = (meta.pm2Suggestions && meta.pm2Suggestions[osKey]) || '';
  if (meta.detectedType === 'static' || !suggested) {
    return {
      mode: 'none',
      process: '',
      startArguments: 'server.js --name ' + procName,
      entryFile: meta.detectedEntry || 'server.js',
      processName: procName,
    };
  }
  return {
    mode: 'create',
    process: '',
    startArguments: suggested,
    entryFile: meta.detectedEntry || 'server.js',
    processName: procName,
  };
}

function ensureServerDefaults(serverName) {
  const srv = findServer(serverName);
  if (!appState.remoteByServer[serverName]) {
    appState.remoteByServer[serverName] = { remotePath: defaultRemotePathFor(srv) };
  }
  if (!appState.pm2ByServer[serverName]) {
    appState.pm2ByServer[serverName] = defaultPm2StateFor(srv);
  }
}

function switchTab(tab) {
  appState.activeTab = tab;
  $('tabProject').classList.toggle('active', tab === 'project');
  $('tabServers').classList.toggle('active', tab === 'servers');
  $('viewProject').classList.toggle('hidden', tab !== 'project');
  $('projectFooter').classList.toggle('hidden', tab !== 'project');
  $('viewServers').classList.toggle('hidden', tab !== 'servers');
}

function buildProjectPayload() {
  const rawPaths = $('inputDeployPath').value
    .split(/[,;\\n]/)
    .map((s) => s.trim().replace(/\\\\/g, '/').replace(/^\\/+|\\/+$/g, ''))
    .filter(Boolean);
  const deployPath = rawPaths.length ? [...new Set(rawPaths)] : ['.'];
  const deployFolder = $('inputDeployFolder').value.trim();
  const identityName = $('inputIdentity').value.trim();
  const manifestFile = $('inputManifest').value.trim() || 'jw-deploys.json';
  const backupEnabled = $('toggleBackup').checked;
  const backupFolder = $('inputBackupFolder').value.trim() || 'BKP';
  const preCmd = $('inputPreDeploy').value.trim();
  const postCustom = $('inputPostCustom').value.trim();
  const postDeployCommands = [];
  if ($('checkNpmInstall').checked) postDeployCommands.push('npm i');
  if (postCustom) postDeployCommands.push(postCustom);

  const remoteByServer = {};
  const pm2ByServer = {};
  for (const name of appState.selectedServers) {
    const r = appState.remoteByServer[name] || { remotePath: '' };
    remoteByServer[name] = { remotePath: String(r.remotePath || '').trim() };
    const srv = findServer(name);
    if (!srv || srv.protocol === 'ssh') {
      const p = appState.pm2ByServer[name];
      if (p && p.mode === 'existing') {
        pm2ByServer[name] = { mode: 'existing', process: String(p.process || '').trim() };
      } else if (p && p.mode === 'create') {
        pm2ByServer[name] = { mode: 'create', startArguments: String(p.startArguments || '').trim() };
      } else {
        pm2ByServer[name] = { mode: 'none' };
      }
    }
  }

  return {
    servers: [...appState.selectedServers],
    deployPath,
    deployFolder,
    manifestFile,
    identity: { name: identityName },
    backup: { enabled: backupEnabled, folder: backupFolder, format: 'tar.gz' },
    preDeployCommands: preCmd ? [preCmd] : [],
    postDeployCommands,
    remoteByServer,
    pm2ByServer,
  };
}

function buildPreviewJson(payload) {
  const preview = {
    deployPath: payload.deployPath,
    deployFolder: payload.deployFolder || 'minha-app',
    postDeployCommands: payload.postDeployCommands,
    backup: payload.backup,
    manifestFile: payload.manifestFile,
    identity: payload.identity,
    servers: payload.servers,
    remoteByServer: payload.remoteByServer,
  };
  if (payload.preDeployCommands.length) {
    preview.preDeployCommands = payload.preDeployCommands;
  }
  const pm2Clean = {};
  for (const [k, v] of Object.entries(payload.pm2ByServer || {})) {
    if (v.mode === 'existing' && v.process) pm2Clean[k] = { process: v.process };
    else if (v.mode === 'create' && v.startArguments) pm2Clean[k] = { startArguments: v.startArguments };
  }
  if (Object.keys(pm2Clean).length) preview.pm2ByServer = pm2Clean;
  return preview;
}

function validateProjectPayload(payload) {
  if (!appState.hasWorkspace) return 'Abra uma pasta de projeto no VS Code.';
  if (!payload.servers.length) return 'Selecione ao menos 1 servidor de destino.';
  if (!payload.deployFolder || /[\\\\/:*?"<>|]/.test(payload.deployFolder)) {
    return 'Informe um nome válido para a pasta no servidor.';
  }
  for (const srvName of payload.servers) {
    const rp = payload.remoteByServer[srvName]?.remotePath;
    if (!rp) return 'Informe o caminho remoto base para ' + srvName + '.';
    const pm2 = payload.pm2ByServer[srvName];
    if (pm2 && pm2.mode === 'existing' && (!pm2.process || /\\s/.test(pm2.process))) {
      return 'Selecione ou informe o nome do processo PM2 para ' + srvName + '.';
    }
    if (pm2 && pm2.mode === 'create' && !pm2.startArguments) {
      return 'Informe o comando de inicialização do PM2 para ' + srvName + '.';
    }
  }
  return null;
}

function updateLivePreviewAndValidation() {
  const payload = buildProjectPayload();
  $('jsonPreview').textContent = JSON.stringify(buildPreviewJson(payload), null, 2);
  const err = validateProjectPayload(payload);
  const summary = $('validationSummary');
  const saveBtn = $('btnSaveProject');
  if (err) {
    summary.className = 'pill pill-warning';
    summary.innerHTML = icon('alert') + ' ' + escapeHtml(err);
    saveBtn.disabled = true;
  } else {
    summary.className = 'pill pill-success';
    summary.innerHTML = icon('check') + ' Tudo pronto para salvar (' + escapeHtml(payload.servers.join(', ')) + ')';
    saveBtn.disabled = false;
  }
  $('backupFolderField').classList.toggle('hidden', !$('toggleBackup').checked);
}

function renderProjectServers() {
  const grid = $('projectServersGrid');
  const empty = $('noServersEmpty');
  grid.innerHTML = '';

  if (!appState.servers.length) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  for (const srv of appState.servers) {
    const isSelected = appState.selectedServers.includes(srv.name);
    const status = appState.testStatus[srv.name];
    const card = document.createElement('div');
    card.className = 'server-card' + (isSelected ? ' selected' : '');

    let statusHtml = '';
    if (status === 'testing') {
      statusHtml = '<span class="pill pill-info"><span class="spinner"></span> Testando...</span>';
    } else if (status && status.ok) {
      statusHtml = '<span class="pill pill-success">' + icon('check') + ' Online</span>';
    } else if (status && !status.ok) {
      statusHtml = '<span class="pill pill-danger" title="' + escapeHtml(status.error) + '">' + icon('close') + ' Falha</span>';
    }

    card.innerHTML =
      '<div class="server-card-top">' +
        '<div class="server-card-name">' +
          '<span class="check-box">' + (isSelected ? icon('check') : '') + '</span>' +
          '<span>' + escapeHtml(srv.name) + '</span>' +
        '</div>' +
        '<div style="display:flex;gap:5px;">' +
          '<span class="pill pill-neutral">' + (srv.os === 'windows' ? icon('windows') + ' Windows' : icon('linux') + ' Linux') + '</span>' +
          '<span class="pill pill-info">' + escapeHtml(srv.protocol.toUpperCase()) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="server-meta">' + escapeHtml(srv.user) + '@' + escapeHtml(srv.host) + ':' + escapeHtml(srv.port) + '</div>' +
      '<div class="server-card-footer">' +
        '<button type="button" class="btn btn-secondary btn-sm btn-test-srv" data-srv="' + escapeHtml(srv.name) + '">' + icon('bolt') + ' Testar conexão</button>' +
        statusHtml +
      '</div>' +
      (status && !status.ok ? '<div class="text-muted mt-8" style="color:#fca5a5;">' + escapeHtml(status.error) + '</div>' : '');

    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-test-srv')) return;
      if (appState.selectedServers.includes(srv.name)) {
        appState.selectedServers = appState.selectedServers.filter((n) => n !== srv.name);
      } else {
        appState.selectedServers.push(srv.name);
        ensureServerDefaults(srv.name);
      }
      renderProjectServers();
      renderRemotePaths();
      renderPm2Section();
      updateLivePreviewAndValidation();
    });

    card.querySelector('.btn-test-srv').addEventListener('click', (e) => {
      e.stopPropagation();
      appState.testStatus[srv.name] = 'testing';
      renderProjectServers();
      renderGlobalServersList();
      vscode.postMessage({
        type: 'testServer',
        serverName: srv.name,
        remotePath: appState.remoteByServer[srv.name]?.remotePath || '',
      });
    });

    grid.appendChild(card);
  }
}

function renderFolderChips() {
  const wrap = $('folderChips');
  wrap.innerHTML = '';
  const folders = (appState.metadata && appState.metadata.workspaceFolders) || ['.'];
  const activeSet = new Set(
    $('inputDeployPath').value
      .split(/[,;\\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
  );
  for (const folder of folders.slice(0, 12)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'folder-chip' + (activeSet.has(folder) ? ' active' : '');
    btn.textContent = folder === '.' ? '. (raiz)' : folder;
    btn.addEventListener('click', () => {
      const current = $('inputDeployPath').value
        .split(/[,;\\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (folder === '.') {
        $('inputDeployPath').value = '.';
      } else {
        const filtered = current.filter((x) => x !== '.');
        const idx = filtered.indexOf(folder);
        if (idx >= 0) filtered.splice(idx, 1);
        else filtered.push(folder);
        $('inputDeployPath').value = filtered.length ? filtered.join(', ') : '.';
      }
      renderFolderChips();
      updateLivePreviewAndValidation();
    });
    wrap.appendChild(btn);
  }
}

function renderRemotePaths() {
  const container = $('remotePathsContainer');
  container.innerHTML = '';
  if (!appState.selectedServers.length) {
    container.innerHTML = '<div class="text-muted">Selecione ao menos um servidor acima para definir os caminhos remotos.</div>';
    return;
  }

  const label = document.createElement('div');
  label.style.fontWeight = '600';
  label.style.fontSize = '12px';
  label.style.marginBottom = '4px';
  label.textContent = 'Caminho remoto base por servidor';
  container.appendChild(label);

  const deployFolder = $('inputDeployFolder').value.trim() || 'minha-app';

  for (const srvName of appState.selectedServers) {
    ensureServerDefaults(srvName);
    const srv = findServer(srvName);
    const remotePath = appState.remoteByServer[srvName].remotePath || '';
    const fullPreview = [remotePath.replace(/\\\\/g, '/').replace(/\\/+$/, ''), deployFolder].filter(Boolean).join('/');

    const row = document.createElement('div');
    row.className = 'remote-path-row';
    row.innerHTML =
      '<div>' +
        '<div style="font-weight:700;">' + escapeHtml(srvName) + '</div>' +
        '<div class="text-muted" style="display:flex;align-items:center;gap:4px;">' + (srv && srv.os === 'windows' ? icon('windows') + ' Windows' : icon('linux') + ' Linux') + '</div>' +
      '</div>' +
      '<div>' +
        '<input type="text" class="mono remote-path-input" data-srv="' + escapeHtml(srvName) + '" value="' + escapeHtml(remotePath) + '" placeholder="' + (srv && srv.os === 'windows' ? 'Ex.: C:/server' : 'Ex.: /home/deploys') + '">' +
        '<div class="path-preview" id="preview-path-' + escapeHtml(srvName) + '" style="display:flex;align-items:center;gap:5px;">' + icon('folder') + ' Destino final: ' + escapeHtml(fullPreview) + '</div>' +
      '</div>';

    row.querySelector('.remote-path-input').addEventListener('input', (e) => {
      appState.remoteByServer[srvName] = { remotePath: e.target.value };
      const cleanBase = e.target.value.trim().replace(/\\\\/g, '/').replace(/\\/+$/, '');
      const folder = $('inputDeployFolder').value.trim() || 'minha-app';
      const previewEl = row.querySelector('.path-preview');
      previewEl.innerHTML = icon('folder') + ' Destino final: ' + escapeHtml([cleanBase, folder].filter(Boolean).join('/'));
      updateLivePreviewAndValidation();
    });

    container.appendChild(row);
  }
}

function renderPm2Section() {
  const container = $('pm2ServersContainer');
  container.innerHTML = '';
  if (!appState.selectedServers.length) {
    container.innerHTML = '<div class="text-muted">Selecione ao menos um servidor no Passo 1 para configurar o PM2 e consultar portas livres.</div>';
    return;
  }

  for (const srvName of appState.selectedServers) {
    ensureServerDefaults(srvName);
    const srv = findServer(srvName);
    const box = document.createElement('div');
    box.className = 'pm2-server-box';

    if (srv && srv.protocol !== 'ssh') {
      box.innerHTML =
        '<div class="pm2-server-header">' +
          '<strong>' + escapeHtml(srvName) + ' (FTP)</strong>' +
          '<span class="pill pill-neutral">PM2 requer SSH</span>' +
        '</div>' +
        '<div class="text-muted">Este servidor usa FTP, portanto o gerenciamento automático de PM2 e portas não se aplica.</div>';
      container.appendChild(box);
      continue;
    }

    const pm2 = appState.pm2ByServer[srvName];
    const procs = appState.pm2ProcessesByServer[srvName];
    const isLoadingPm2 = Boolean(appState.pm2LoadingByServer[srvName]);
    const portsState = appState.portsByServer[srvName];
    const isLoadingPorts = Boolean(appState.portsLoadingByServer[srvName]);
    const isOpeningFw = Boolean(appState.firewallLoadingByServer[srvName]);
    const appSlug = sanitizeSlug($('inputDeployFolder').value || appState.metadata.projectName || 'minha-app');

    let modeBodyHtml = '';
    if (pm2.mode === 'existing') {
      let procListHtml = '';
      if (procs && procs.error) {
        procListHtml = '<div class="alert alert-danger mt-8" style="margin-bottom:0;">' + escapeHtml(procs.error) + '</div>';
      } else if (procs && Array.isArray(procs.list)) {
        if (!procs.list.length) {
          procListHtml = '<div class="text-muted mt-8">Nenhum processo PM2 rodando neste servidor ainda. Dica: use o modo <strong>"Criar no 1º deploy"</strong>!</div>';
        } else {
          procListHtml = '<div class="pm2-list">' + procs.list.map((p) => {
            const selected = pm2.process === p.name;
            const online = String(p.status).toLowerCase() === 'online';
            return (
              '<div class="pm2-proc-card' + (selected ? ' selected' : '') + '" data-pick-proc="' + escapeHtml(p.name) + '">' +
                '<div class="pm2-proc-top">' +
                  '<span>#' + escapeHtml(p.id) + ' · ' + escapeHtml(p.name) + '</span>' +
                  '<span class="pill ' + (online ? 'pill-success' : 'pill-danger') + '">' + escapeHtml(p.status) + '</span>' +
                '</div>' +
                '<div class="pm2-proc-meta">CPU: ' + escapeHtml(p.cpu) + '% · RAM: ' + escapeHtml(p.memoryFormatted || '0 B') + ' · Restarts: ' + escapeHtml(p.restarts || 0) + '</div>' +
              '</div>'
            );
          }).join('') + '</div>';
        }
      }

      modeBodyHtml =
        '<div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;">' +
          '<div class="field" style="flex:1;min-width:220px;">' +
            '<label>Nome do processo PM2 existente</label>' +
            '<input type="text" class="mono pm2-existing-input" value="' + escapeHtml(pm2.process || '') + '" placeholder="Ex.: minha-api (sem espaços)">' +
          '</div>' +
          '<button type="button" class="btn btn-secondary btn-fetch-pm2"' + (isLoadingPm2 ? ' disabled' : '') + '>' +
            (isLoadingPm2 ? '<span class="spinner"></span> Buscando...' : '↻ Buscar processos no servidor') +
          '</button>' +
        '</div>' +
        procListHtml;
    } else if (pm2.mode === 'create') {
      modeBodyHtml =
        '<div class="text-muted" style="margin-bottom:10px;display:flex;align-items:center;gap:6px;">' +
          icon('info') + '<span>O JW só executará o <code>pm2 start</code> <strong>depois</strong> que os arquivos forem enviados no primeiro deploy — evitando erros de pasta vazia!</span>' +
        '</div>' +
        '<div class="preset-row" style="margin-bottom:10px;">' +
          '<button type="button" class="preset-chip btn-pm2-tpl" data-tpl="node">Template Node.js</button>' +
          '<button type="button" class="preset-chip btn-pm2-tpl" data-tpl="ecosystem">Template Ecosystem</button>' +
          '<button type="button" class="preset-chip btn-pm2-tpl" data-tpl="dotnet">Template ASP.NET Core (.dll)</button>' +
        '</div>' +
        '<div class="field">' +
          '<label>Argumentos do comando <code>pm2 start</code></label>' +
          '<input type="text" class="mono pm2-start-input" value="' + escapeHtml(pm2.startArguments || '') + '" placeholder="Ex.: dist/server.js --name ' + escapeHtml(appSlug) + '">' +
        '</div>' +
        '<div class="cmd-preview">$ pm2 start ' + escapeHtml(pm2.startArguments || '<informe os argumentos acima>') + '</div>';
    } else {
      modeBodyHtml =
        '<div class="text-muted">Nenhum processo PM2 será parado ou reiniciado neste servidor durante o deploy.</div>';
    }

    // Subseção de Portas & Firewall
    let portsResultHtml = '';
    if (portsState && portsState.error) {
      portsResultHtml = '<div class="text-muted mt-8" style="color:#fca5a5;display:flex;align-items:center;gap:5px;">' + icon('close') + ' ' + escapeHtml(portsState.error) + '</div>';
    } else if (portsState && Array.isArray(portsState.freePorts)) {
      portsResultHtml =
        '<div class="port-chips">' +
          '<span class="text-muted" style="align-self:center;">Portas livres sugeridas (clique para preencher):</span>' +
          portsState.freePorts.map((port) => '<button type="button" class="port-chip" data-port="' + port + '">:' + port + '</button>').join('') +
        '</div>';
    }

    box.innerHTML =
      '<div class="pm2-server-header">' +
        '<div style="display:flex;align-items:center;gap:8px;">' +
          '<strong>' + escapeHtml(srvName) + '</strong>' +
          '<span class="pill pill-neutral">' + (srv && srv.os === 'windows' ? icon('windows') + ' Windows' : icon('linux') + ' Linux') + '</span>' +
        '</div>' +
        '<span class="text-muted">' + escapeHtml(srv ? srv.host : '') + '</span>' +
      '</div>' +
      '<div class="mode-cards">' +
        '<div class="mode-card' + (pm2.mode === 'create' ? ' active' : '') + '" data-mode="create">' +
          '<div class="mode-card-title">' + icon('sparkles') + ' Criar no 1º Deploy</div>' +
          '<div class="mode-card-desc">Ideal para projeto novo. Sobe automaticamente após enviar os arquivos.</div>' +
        '</div>' +
        '<div class="mode-card' + (pm2.mode === 'existing' ? ' active' : '') + '" data-mode="existing">' +
          '<div class="mode-card-title">' + icon('link') + ' Processo Existente</div>' +
          '<div class="mode-card-desc">Busca a lista ao vivo do PM2 remoto para você clicar e vincular.</div>' +
        '</div>' +
        '<div class="mode-card' + (pm2.mode === 'none' ? ' active' : '') + '" data-mode="none">' +
          '<div class="mode-card-title">' + icon('ban') + ' Sem PM2</div>' +
          '<div class="mode-card-desc">Apenas transfere arquivos (frontend estático, IIS ou controle manual).</div>' +
        '</div>' +
      '</div>' +
      modeBodyHtml +
      '<div class="ports-panel">' +
        '<div class="ports-toolbar">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<button type="button" class="btn btn-secondary btn-sm btn-check-ports"' + (isLoadingPorts ? ' disabled' : '') + '>' +
              (isLoadingPorts ? '<span class="spinner"></span> Verificando portas...' : icon('search') + ' Descobrir portas livres') +
            '</button>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;">' +
            '<input type="number" class="mono fw-port-input" placeholder="Porta (ex: 5005)" style="width:140px;padding:5px 8px;font-size:12px;" min="1" max="65535">' +
            '<button type="button" class="btn btn-secondary btn-sm btn-open-fw"' + (isOpeningFw ? ' disabled' : '') + '>' +
              (isOpeningFw ? '<span class="spinner"></span> Abrindo...' : icon('shield') + ' Liberar Firewall') +
            '</button>' +
          '</div>' +
        '</div>' +
        portsResultHtml +
      '</div>';

    // Mode card clicks
    box.querySelectorAll('.mode-card').forEach((card) => {
      card.addEventListener('click', () => {
        appState.pm2ByServer[srvName].mode = card.dataset.mode;
        renderPm2Section();
        updateLivePreviewAndValidation();
      });
    });

    const existingInput = box.querySelector('.pm2-existing-input');
    if (existingInput) {
      existingInput.addEventListener('input', (e) => {
        appState.pm2ByServer[srvName].process = e.target.value;
        updateLivePreviewAndValidation();
      });
    }

    const fetchBtn = box.querySelector('.btn-fetch-pm2');
    if (fetchBtn) {
      fetchBtn.addEventListener('click', () => {
        appState.pm2LoadingByServer[srvName] = true;
        renderPm2Section();
        vscode.postMessage({ type: 'listPm2', serverName: srvName });
      });
    }

    box.querySelectorAll('[data-pick-proc]').forEach((el) => {
      el.addEventListener('click', () => {
        appState.pm2ByServer[srvName].process = el.dataset.pickProc;
        renderPm2Section();
        updateLivePreviewAndValidation();
      });
    });

    const startInput = box.querySelector('.pm2-start-input');
    if (startInput) {
      startInput.addEventListener('input', (e) => {
        appState.pm2ByServer[srvName].startArguments = e.target.value;
        box.querySelector('.cmd-preview').textContent = '$ pm2 start ' + (e.target.value.trim() || '<informe os argumentos acima>');
        updateLivePreviewAndValidation();
      });
    }

    box.querySelectorAll('.btn-pm2-tpl').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = btn.dataset.tpl;
        const entry = appState.metadata.detectedEntry || '';
        let cmd = '';
        if (tpl === 'ecosystem') {
          cmd = entry.includes('ecosystem') ? entry : 'ecosystem.config.js';
        } else if (tpl === 'dotnet') {
          const dll = entry.endsWith('.dll') ? entry : appSlug + '.dll';
          cmd = 'dotnet --name ' + appSlug + ' -- ' + dll;
        } else {
          const script = (entry && entry.endsWith('.js') && !entry.includes('ecosystem')) ? entry : 'dist/server.js';
          cmd = script + ' --name ' + appSlug;
        }
        appState.pm2ByServer[srvName].startArguments = cmd;
        renderPm2Section();
        updateLivePreviewAndValidation();
      });
    });

    const btnPorts = box.querySelector('.btn-check-ports');
    if (btnPorts) {
      btnPorts.addEventListener('click', () => {
        appState.portsLoadingByServer[srvName] = true;
        renderPm2Section();
        vscode.postMessage({ type: 'checkPorts', serverName: srvName, startPort: '5000' });
      });
    }

    const fwInput = box.querySelector('.fw-port-input');
    box.querySelectorAll('.port-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (fwInput) fwInput.value = chip.dataset.port;
        showToast('Porta ' + chip.dataset.port + ' selecionada! Clique em "Liberar Firewall" se precisar abrir no servidor.');
      });
    });

    const btnFw = box.querySelector('.btn-open-fw');
    if (btnFw) {
      btnFw.addEventListener('click', () => {
        const portVal = parseInt(fwInput ? fwInput.value : '', 10);
        if (!Number.isInteger(portVal) || portVal < 1 || portVal > 65535) {
          showToast('Informe uma porta válida entre 1 e 65535.', 'error');
          return;
        }
        appState.firewallLoadingByServer[srvName] = true;
        renderPm2Section();
        vscode.postMessage({ type: 'openFirewallPort', serverName: srvName, port: String(portVal) });
      });
    }

    container.appendChild(box);
  }
}

/* ================= GLOBAL SERVERS TAB ================= */
function resetServerForm() {
  appState.editingServerOriginalName = null;
  $('serverFormTitle').textContent = 'Adicionar Novo Servidor';
  $('btnCancelEditServer').classList.add('hidden');
  $('serverFormError').classList.add('hidden');
  $('srvName').value = '';
  $('srvProtocol').value = 'ssh';
  $('srvOs').value = 'linux';
  $('srvHost').value = '';
  $('srvPort').value = '22';
  $('srvUser').value = '';
  $('srvAuthType').value = 'password';
  $('srvPassword').value = '';
  $('srvPasswordHint').textContent = '';
  $('srvKeyPath').value = '~/.ssh/id_rsa';
  syncServerFormVisibility();
}

function loadServerIntoForm(srv) {
  appState.editingServerOriginalName = srv.name;
  $('serverFormTitle').textContent = 'Editar Servidor: ' + srv.name;
  $('btnCancelEditServer').classList.remove('hidden');
  $('serverFormError').classList.add('hidden');
  $('srvName').value = srv.name;
  $('srvProtocol').value = srv.protocol || 'ssh';
  $('srvOs').value = srv.os || 'linux';
  $('srvHost').value = srv.host || '';
  $('srvPort').value = String(srv.port || 22);
  $('srvUser').value = srv.user || '';
  $('srvAuthType').value = srv.authType || 'password';
  $('srvPassword').value = '';
  $('srvPasswordHint').textContent = srv.hasPassword ? 'Deixe vazio para manter a senha salva' : '';
  $('srvKeyPath').value = srv.keyPath || '~/.ssh/id_rsa';
  syncServerFormVisibility();
  $('serverFormCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function syncServerFormVisibility() {
  const protocol = $('srvProtocol').value;
  const authType = protocol === 'ftp' ? 'password' : $('srvAuthType').value;
  $('srvAuthTypeWrap').classList.toggle('hidden', protocol === 'ftp');
  $('srvPasswordWrap').classList.toggle('hidden', authType === 'key');
  $('srvKeyWrap').classList.toggle('hidden', authType !== 'key');
}

function renderGlobalServersList() {
  const list = $('globalServersList');
  const empty = $('globalServersEmpty');
  list.innerHTML = '';

  if (!appState.servers.length) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  for (const srv of appState.servers) {
    const status = appState.testStatus[srv.name];
    const isConfirming = appState.confirmDeleteServer === srv.name;
    const card = document.createElement('div');
    card.className = 'server-card';
    card.style.cursor = 'default';

    let statusPill = '';
    if (status === 'testing') {
      statusPill = '<span class="pill pill-info"><span class="spinner"></span> Testando</span>';
    } else if (status && status.ok) {
      statusPill = '<span class="pill pill-success">' + icon('check') + ' Online</span>';
    } else if (status && !status.ok) {
      statusPill = '<span class="pill pill-danger">' + icon('close') + ' Falha</span>';
    }

    card.innerHTML =
      '<div class="server-card-top">' +
        '<div class="server-card-name">' + escapeHtml(srv.name) + '</div>' +
        '<div style="display:flex;gap:5px;">' +
          '<span class="pill pill-neutral">' + (srv.os === 'windows' ? icon('windows') + ' Windows' : icon('linux') + ' Linux') + '</span>' +
          '<span class="pill pill-info">' + escapeHtml(srv.protocol.toUpperCase()) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="server-meta">' + escapeHtml(srv.user) + '@' + escapeHtml(srv.host) + ':' + escapeHtml(srv.port) + ' · ' + (srv.authType === 'key' ? 'Chave SSH' : 'Senha') + '</div>' +
      '<div class="server-card-footer">' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-secondary btn-sm btn-g-test">' + icon('bolt') + ' Testar</button>' +
          '<button type="button" class="btn btn-secondary btn-sm btn-g-edit">' + icon('edit') + ' Editar</button>' +
          (isConfirming
            ? '<button type="button" class="btn btn-danger btn-sm btn-g-del-yes">Confirmar exclusão</button>' +
              '<button type="button" class="btn btn-ghost btn-sm btn-g-del-no">Cancelar</button>'
            : '<button type="button" class="btn btn-danger btn-sm btn-g-del" title="Remover servidor">' + icon('trash') + '</button>') +
        '</div>' +
        statusPill +
      '</div>' +
      (status && !status.ok ? '<div class="text-muted mt-8" style="color:#fca5a5;">' + escapeHtml(status.error) + '</div>' : '');

    card.querySelector('.btn-g-test').addEventListener('click', () => {
      appState.testStatus[srv.name] = 'testing';
      renderProjectServers();
      renderGlobalServersList();
      vscode.postMessage({ type: 'testServer', serverName: srv.name });
    });

    card.querySelector('.btn-g-edit').addEventListener('click', () => loadServerIntoForm(srv));

    const delBtn = card.querySelector('.btn-g-del');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        appState.confirmDeleteServer = srv.name;
        renderGlobalServersList();
      });
    }
    const delYes = card.querySelector('.btn-g-del-yes');
    if (delYes) {
      delYes.addEventListener('click', () => {
        vscode.postMessage({ type: 'deleteServer', serverName: srv.name });
      });
    }
    const delNo = card.querySelector('.btn-g-del-no');
    if (delNo) {
      delNo.addEventListener('click', () => {
        appState.confirmDeleteServer = null;
        renderGlobalServersList();
      });
    }

    list.appendChild(card);
  }
}

/* ================= APPLY PRESET ================= */
function applyPreset(preset) {
  const meta = appState.metadata || {};
  const slug = sanitizeSlug($('inputDeployFolder').value || meta.projectName || 'minha-app');

  document.querySelectorAll('[data-preset]').forEach((el) => {
    el.classList.toggle('active', el.dataset.preset === preset);
  });

  if (preset === 'node') {
    $('checkNpmInstall').checked = true;
    const entry = (meta.detectedEntry && meta.detectedEntry.endsWith('.js') && !meta.detectedEntry.includes('ecosystem'))
      ? meta.detectedEntry : 'dist/server.js';
    for (const s of appState.selectedServers) {
      ensureServerDefaults(s);
      appState.pm2ByServer[s].mode = 'create';
      appState.pm2ByServer[s].startArguments = entry + ' --name ' + slug;
    }
  } else if (preset === 'ecosystem') {
    $('checkNpmInstall').checked = true;
    for (const s of appState.selectedServers) {
      ensureServerDefaults(s);
      appState.pm2ByServer[s].mode = 'create';
      appState.pm2ByServer[s].startArguments = 'ecosystem.config.js';
    }
  } else if (preset === 'dotnet') {
    $('checkNpmInstall').checked = false;
    $('inputPreDeploy').value = 'dotnet publish -c Release -o publish';
    $('inputDeployPath').value = 'publish';
    const dll = (meta.detectedEntry && meta.detectedEntry.endsWith('.dll')) ? meta.detectedEntry : (slug + '.dll');
    for (const s of appState.selectedServers) {
      ensureServerDefaults(s);
      appState.pm2ByServer[s].mode = 'create';
      appState.pm2ByServer[s].startArguments = 'dotnet --name ' + slug + ' -- ' + dll;
    }
    renderFolderChips();
  } else if (preset === 'static') {
    $('checkNpmInstall').checked = false;
    for (const s of appState.selectedServers) {
      ensureServerDefaults(s);
      appState.pm2ByServer[s].mode = 'none';
    }
  }

  renderPm2Section();
  updateLivePreviewAndValidation();
  showToast('Preset "' + preset.toUpperCase() + '" aplicado com sucesso!');
}

/* ================= HYDRATE FROM BOOTSTRAP ================= */
function hydrateFromBootstrap(data) {
  appState.hasWorkspace = Boolean(data.hasWorkspace);
  appState.workspacePath = data.workspacePath || '';
  appState.workspaceName = data.workspaceName || 'JW Deploy';
  appState.servers = Array.isArray(data.servers) ? data.servers : [];
  appState.metadata = data.metadata || {};

  $('workspaceName').textContent = appState.workspaceName;
  $('workspacePath').textContent = appState.workspacePath || 'Nenhuma pasta aberta no VS Code';
  $('noWorkspaceAlert').classList.toggle('hidden', appState.hasWorkspace);

  const cfg = data.existingConfig;
  const pill = $('statusPill');
  if (cfg) {
    pill.className = 'pill pill-success';
    pill.innerHTML = icon('check') + ' Projeto configurado (.jw)';
  } else {
    pill.className = 'pill pill-warning';
    pill.innerHTML = icon('circle') + ' Não inicializado';
  }

  $('detectTitle').textContent = 'Detectado: ' + (appState.metadata.detectedLabel || 'Projeto padrão');
  document.querySelectorAll('[data-preset]').forEach((el) => {
    el.classList.toggle('active', el.dataset.preset === appState.metadata.detectedType);
  });

  if (cfg) {
    const rawServers = Array.isArray(cfg.servers) ? cfg.servers : (cfg.server ? [cfg.server] : []);
    appState.selectedServers = rawServers.map(normalizeServerName).filter((n) => findServer(n));
    $('inputDeployPath').value = Array.isArray(cfg.deployPath) ? cfg.deployPath.join(', ') : (cfg.deployPath || '.');
    $('inputDeployFolder').value = cfg.deployFolder || appState.metadata.projectName || '';
    $('inputIdentity').value = (cfg.identity && cfg.identity.name) || appState.metadata.username || '';
    $('inputManifest').value = cfg.manifestFile || 'jw-deploys.json';
    $('toggleBackup').checked = !(cfg.backup && cfg.backup.enabled === false);
    $('inputBackupFolder').value = (cfg.backup && cfg.backup.folder) || 'BKP';
    $('inputPreDeploy').value = Array.isArray(cfg.preDeployCommands) && cfg.preDeployCommands.length
      ? cfg.preDeployCommands[0] : '';

    const postCmds = Array.isArray(cfg.postDeployCommands) ? cfg.postDeployCommands : [];
    $('checkNpmInstall').checked = postCmds.includes('npm i');
    const customPost = postCmds.find((c) => c !== 'npm i') || '';
    $('inputPostCustom').value = customPost;

    appState.remoteByServer = {};
    appState.pm2ByServer = {};
    for (const rawName of rawServers) {
      const normalized = normalizeServerName(rawName);
      const rEntry = (cfg.remoteByServer && (cfg.remoteByServer[rawName] || cfg.remoteByServer[normalized]))
        || (cfg.remote ? { remotePath: cfg.remote.remotePath } : null);
      if (rEntry && rEntry.remotePath) {
        appState.remoteByServer[normalized] = { remotePath: rEntry.remotePath };
      }
      const pEntry = (cfg.pm2ByServer && (cfg.pm2ByServer[rawName] || cfg.pm2ByServer[normalized])) || cfg.pm2;
      if (pEntry && pEntry.process !== undefined) {
        appState.pm2ByServer[normalized] = {
          mode: 'existing',
          process: String(pEntry.process),
          startArguments: defaultPm2StateFor(findServer(normalized)).startArguments,
        };
      } else if (pEntry && pEntry.startArguments) {
        appState.pm2ByServer[normalized] = {
          mode: 'create',
          process: '',
          startArguments: String(pEntry.startArguments),
        };
      } else {
        appState.pm2ByServer[normalized] = {
          mode: 'none',
          process: '',
          startArguments: defaultPm2StateFor(findServer(normalized)).startArguments,
        };
      }
    }
  } else {
    appState.selectedServers = appState.servers.length === 1 ? [appState.servers[0].name] : [];
    $('inputDeployPath').value = (appState.metadata.suggestedDeployPath || ['.']).join(', ');
    $('inputDeployFolder').value = appState.metadata.projectName || '';
    $('inputIdentity').value = appState.metadata.username || '';
    $('inputManifest').value = 'jw-deploys.json';
    $('toggleBackup').checked = true;
    $('inputBackupFolder').value = 'BKP';
    $('inputPreDeploy').value = appState.metadata.suggestedPreDeploy || '';
    $('checkNpmInstall').checked = Boolean(appState.metadata.suggestedNpmInstall);
    $('inputPostCustom').value = '';
    appState.remoteByServer = {};
    appState.pm2ByServer = {};
    for (const s of appState.selectedServers) ensureServerDefaults(s);
  }

  switchTab(data.activeTab || 'project');
  renderProjectServers();
  renderFolderChips();
  renderRemotePaths();
  renderPm2Section();
  renderGlobalServersList();
  updateLivePreviewAndValidation();
}

/* ================= EVENT BINDINGS ================= */
$('tabProject').addEventListener('click', () => switchTab('project'));
$('tabServers').addEventListener('click', () => switchTab('servers'));
$('btnGoToAddServer').addEventListener('click', () => { resetServerForm(); switchTab('servers'); $('srvName').focus(); });
$('btnEmptyAddServer').addEventListener('click', () => { resetServerForm(); switchTab('servers'); $('srvName').focus(); });
$('btnNewGlobalServer').addEventListener('click', () => { resetServerForm(); $('srvName').focus(); });
$('btnCancelEditServer').addEventListener('click', resetServerForm);

$('srvProtocol').addEventListener('change', () => {
  const portInput = $('srvPort');
  if ($('srvProtocol').value === 'ftp' && portInput.value === '22') portInput.value = '21';
  if ($('srvProtocol').value === 'ssh' && portInput.value === '21') portInput.value = '22';
  syncServerFormVisibility();
});
$('srvAuthType').addEventListener('change', syncServerFormVisibility);
$('btnTogglePwd').addEventListener('click', () => {
  const input = $('srvPassword');
  input.type = input.type === 'password' ? 'text' : 'password';
});

$('btnSaveServer').addEventListener('click', () => {
  $('serverFormError').classList.add('hidden');
  const btn = $('btnSaveServer');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Salvando...';
  vscode.postMessage({
    type: 'saveServer',
    server: {
      originalName: appState.editingServerOriginalName || undefined,
      name: $('srvName').value.trim(),
      protocol: $('srvProtocol').value,
      os: $('srvOs').value,
      host: $('srvHost').value.trim(),
      port: Number($('srvPort').value),
      user: $('srvUser').value.trim(),
      authType: $('srvAuthType').value,
      password: $('srvPassword').value,
      keyPath: $('srvKeyPath').value.trim(),
    },
  });
});

document.querySelectorAll('[data-preset]').forEach((el) => {
  el.addEventListener('click', () => applyPreset(el.dataset.preset));
});

document.querySelectorAll('[data-pre]').forEach((el) => {
  el.addEventListener('click', () => {
    $('inputPreDeploy').value = el.dataset.pre;
    updateLivePreviewAndValidation();
  });
});

['inputDeployPath', 'inputDeployFolder', 'inputIdentity', 'inputManifest', 'inputBackupFolder', 'inputPreDeploy', 'inputPostCustom'].forEach((id) => {
  $(id).addEventListener('input', () => {
    if (id === 'inputDeployPath') renderFolderChips();
    if (id === 'inputDeployFolder') renderRemotePaths();
    updateLivePreviewAndValidation();
  });
});
$('toggleBackup').addEventListener('change', updateLivePreviewAndValidation);
$('checkNpmInstall').addEventListener('change', updateLivePreviewAndValidation);

$('btnSaveProject').addEventListener('click', () => {
  const payload = buildProjectPayload();
  const err = validateProjectPayload(payload);
  if (err) {
    showToast(err, 'error');
    return;
  }
  const btn = $('btnSaveProject');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Salvando...';
  vscode.postMessage({ type: 'saveProject', config: payload });
});

$('btnClosePanel').addEventListener('click', () => vscode.postMessage({ type: 'close' }));
$('btnCloseSaved').addEventListener('click', () => vscode.postMessage({ type: 'close' }));
$('btnFirstDeploy').addEventListener('click', () => vscode.postMessage({ type: 'triggerFirstDeploy' }));
$('btnOpenTerminalInit').addEventListener('click', () => vscode.postMessage({ type: 'openClassicTerminal', command: 'init' }));

/* ================= EXTENSION MESSAGES ================= */
window.addEventListener('message', (event) => {
  const m = event.data;
  if (!m) return;

  if (m.type === 'bootstrap') {
    hydrateFromBootstrap(m);
  }

  if (m.type === 'serverSaved') {
    const btn = $('btnSaveServer');
    btn.disabled = false;
    btn.innerHTML = icon('save') + ' Salvar Servidor';
    if (m.ok) {
      appState.servers = m.servers || [];
      if (!appState.editingServerOriginalName && m.server && !appState.selectedServers.includes(m.server.name)) {
        appState.selectedServers.push(m.server.name);
        ensureServerDefaults(m.server.name);
      }
      resetServerForm();
      renderGlobalServersList();
      renderProjectServers();
      renderRemotePaths();
      renderPm2Section();
      updateLivePreviewAndValidation();
      showToast('Servidor "' + m.server.name + '" salvo com sucesso!');
    } else {
      $('serverFormError').textContent = m.error || 'Erro ao salvar servidor.';
      $('serverFormError').classList.remove('hidden');
    }
  }

  if (m.type === 'serverDeleted') {
    appState.confirmDeleteServer = null;
    if (m.ok) {
      appState.servers = m.servers || [];
      appState.selectedServers = appState.selectedServers.filter((n) => n !== m.serverName);
      renderGlobalServersList();
      renderProjectServers();
      renderRemotePaths();
      renderPm2Section();
      updateLivePreviewAndValidation();
      showToast('Servidor "' + m.serverName + '" removido.');
    } else {
      showToast(m.error || 'Erro ao remover servidor.', 'error');
    }
  }

  if (m.type === 'testServerResult') {
    appState.testStatus[m.serverName] = m.ok ? { ok: true } : { ok: false, error: m.error };
    renderProjectServers();
    renderGlobalServersList();
    if (m.ok) showToast('Conexão com "' + m.serverName + '" validada com sucesso!');
    else showToast('Falha ao conectar em "' + m.serverName + '": ' + m.error, 'error');
  }

  if (m.type === 'listPm2Result') {
    appState.pm2LoadingByServer[m.serverName] = false;
    appState.pm2ProcessesByServer[m.serverName] = m.ok
      ? { list: m.processes || [] }
      : { error: m.error || 'Falha ao consultar PM2.' };
    renderPm2Section();
    if (m.ok) {
      showToast((m.processes || []).length + ' processo(s) PM2 encontrado(s) em ' + m.serverName + '.');
    } else {
      showToast('PM2 em ' + m.serverName + ': ' + m.error, 'error');
    }
  }

  if (m.type === 'checkPortsResult') {
    appState.portsLoadingByServer[m.serverName] = false;
    appState.portsByServer[m.serverName] = m.ok
      ? { freePorts: m.freePorts || [], usedPorts: m.usedPorts || [] }
      : { error: m.error || 'Falha ao consultar portas.' };
    renderPm2Section();
    if (m.ok) showToast('Portas livres carregadas para ' + m.serverName + '.');
    else showToast('Falha ao consultar portas: ' + m.error, 'error');
  }

  if (m.type === 'openFirewallPortResult') {
    appState.firewallLoadingByServer[m.serverName] = false;
    renderPm2Section();
    if (m.ok) showToast('Porta ' + m.port + '/TCP liberada no firewall de ' + m.serverName + '!');
    else showToast('Falha ao abrir porta ' + m.port + ': ' + m.error, 'error');
  }

  if (m.type === 'projectSaved') {
    const btn = $('btnSaveProject');
    btn.disabled = false;
    btn.innerHTML = icon('save') + ' Salvar Configuração (.jw)';
    if (m.ok) {
      $('statusPill').className = 'pill pill-success';
      $('statusPill').innerHTML = icon('check') + ' Projeto configurado (.jw)';
      $('savedBanner').classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      showToast('Configuração (.jw) salva com sucesso!');
    } else {
      showToast(m.error || 'Erro ao salvar configuração.', 'error');
    }
  }
});

vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
  }
}

module.exports = { JwSetupStudioPanel };
