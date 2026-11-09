const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function installedWindowsCli(env = process.env) {
  if (!env.LOCALAPPDATA) return null;
  const root = path.join(env.LOCALAPPDATA, 'Programs', 'JW CLI');
  const node = path.join(root, 'node.exe');
  const script = path.join(root, 'app', 'bin', 'jw.js');
  return fs.existsSync(node) && fs.existsSync(script)
    ? { command: node, prefix: [script], shell: false }
    : null;
}

function resolveCli(vscode) {
  const configured = vscode.workspace.getConfiguration('jw').get('commandPath', '').trim();
  if (configured) return { command: configured, prefix: [], shell: process.platform === 'win32' };
  if (process.platform === 'win32') {
    return installedWindowsCli() || { command: 'jw', prefix: [], shell: true };
  }
  return { command: 'jw', prefix: [], shell: false };
}

function cleanAnsi(value) {
  return String(value).replace(/[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d\/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g, '');
}

function shellQuote(value, platform = process.platform) {
  const text = String(value);
  if (platform === 'win32') return `'${text.replace(/'/g, "''")}'`;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

class JwRunner {
  constructor(vscode, output) {
    this.vscode = vscode;
    this.output = output;
    this.terminal = null;
  }

  workspaceRoot() {
    const folders = this.vscode.workspace.workspaceFolders;
    return folders && folders.length ? folders[0].uri.fsPath : null;
  }

  ensureWorkspace() {
    const root = this.workspaceRoot();
    if (!root) throw new Error('Abra uma pasta de projeto antes de executar o JW.');
    return root;
  }

  openTerminal(args = []) {
    const cwd = this.ensureWorkspace();
    const cli = resolveCli(this.vscode);
    if (!this.terminal || this.terminal.exitStatus) {
      const options = { name: 'JW Deploy', cwd };
      if (process.platform === 'win32') {
        options.shellPath = 'powershell.exe';
        options.shellArgs = ['-NoLogo'];
      }
      this.terminal = this.vscode.window.createTerminal(options);
    }
    const parts = [...cli.prefix, ...args].map((item) => shellQuote(item));
    this.terminal.show();
    const invocation = process.platform === 'win32'
      ? `& ${shellQuote(cli.command)} ${parts.join(' ')}`
      : `${shellQuote(cli.command)} ${parts.join(' ')}`;
    this.terminal.sendText(invocation.trim(), true);
  }

  capture(args = [], options = {}) {
    const cwd = options.cwd || this.ensureWorkspace();
    const cli = resolveCli(this.vscode);
    return new Promise((resolve, reject) => {
      const child = spawn(cli.command, [...cli.prefix, ...args], {
        cwd,
        shell: cli.shell,
        windowsHide: true,
        env: { ...process.env, FORCE_COLOR: '0', CI: '1' },
      });
      let combined = '';
      child.stdout.on('data', (chunk) => { combined += cleanAnsi(chunk); });
      child.stderr.on('data', (chunk) => { combined += cleanAnsi(chunk); });
      child.on('error', (error) => reject(new Error(
        error.code === 'ENOENT'
          ? 'JW CLI não encontrado. Instale o JW ou configure jw.commandPath.'
          : error.message,
      )));
      child.on('close', (code) => {
        if (code === 0) resolve(combined.trim());
        else reject(new Error(combined.trim() || `O comando terminou com código ${code}.`));
      });
    });
  }

  async run(args, options = {}) {
    const cwd = this.ensureWorkspace();
    const cli = resolveCli(this.vscode);
    const title = options.title || `JW ${args.join(' ')}`;
    this.output.clear();
    this.output.appendLine(`> jw ${args.join(' ')}`);
    this.output.appendLine(`Projeto: ${cwd}\n`);
    return this.vscode.window.withProgress({
      location: this.vscode.ProgressLocation.Notification,
      title,
      cancellable: true,
    }, (_progress, token) => new Promise((resolve, reject) => {
      const child = spawn(cli.command, [...cli.prefix, ...args], {
        cwd,
        shell: cli.shell,
        windowsHide: true,
        env: { ...process.env, FORCE_COLOR: '0', CI: '1' },
      });
      let combined = '';
      const append = (chunk) => {
        const text = cleanAnsi(chunk);
        combined += text;
        this.output.append(text);
        if (typeof options.onChunk === 'function') options.onChunk(text);
        if (typeof options.onLine === 'function') {
          for (const line of text.split(/\r?\n/)) {
            if (line.trim()) options.onLine(line.trim());
          }
        }
      };
      child.stdout.on('data', append);
      child.stderr.on('data', append);
      child.on('error', (error) => reject(new Error(
        error.code === 'ENOENT'
          ? 'JW CLI não encontrado. Instale o JW ou configure jw.commandPath.'
          : error.message,
      )));
      child.on('close', (code) => {
        if (code === 0) resolve(combined.trim());
        else reject(new Error(combined.trim() || `O comando terminou com código ${code}.`));
      });
      token.onCancellationRequested(() => child.kill());
    }));
  }
}

module.exports = {
  JwRunner,
  cleanAnsi,
  installedWindowsCli,
  resolveCli,
  shellQuote,
};
