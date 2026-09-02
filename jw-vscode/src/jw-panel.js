const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { JwSnapshotProvider, lastSnapshot, parseStatus } = require('./jw-scm');

const STATUS_LABEL = { A: 'Adicionado', M: 'Modificado', D: 'Excluído' };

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

class JwPanelProvider {
  constructor(vscode, runner, getRoot) {
    this.vscode = vscode;
    this.runner = runner;
    this.getRoot = getRoot;
    this.view = null;
    this.messageValue = '';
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
      this.post({ type: 'state', initialized: true, project: path.basename(rootPath), changes });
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
    if (message.type === 'message') { this.messageValue = String(message.value || ''); return; }
    if (message.type === 'commit') {
      this.messageValue = String(message.value || '');
      return this.vscode.commands.executeCommand('jw.panel.commit', message.mode || 'commit');
    }
    if (message.type === 'open') return this.openChange(message.change);
    if (message.type === 'ignoreFile') return this.ignore(message.path, false);
    if (message.type === 'ignoreFolder') return this.ignore(message.path, true);
    if (message.type === 'openIgnore') return this.openIgnore();
    if (message.type === 'copyPath') return this.vscode.env.clipboard.writeText(String(message.path || ''));
    if (message.type === 'command' && ['jw.deploy', 'jw.deployPreview', 'jw.history', 'jw.openTerminal'].includes(message.command)) {
      return this.vscode.commands.executeCommand(message.command);
    }
  }

  html() {
    const nonce = crypto.randomBytes(16).toString('hex');
    return `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><style>
*{box-sizing:border-box}body{padding:0 8px 12px;margin:0;color:var(--vscode-foreground);font:13px var(--vscode-font-family);user-select:none}.composer{padding-top:2px}.message{width:100%;height:28px;min-height:28px;resize:vertical;padding:5px 7px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,transparent);outline:none;font:inherit}.message:focus{border-color:var(--vscode-focusBorder)}.action-wrap{position:relative;display:flex;margin-top:9px}.commit{flex:1;height:24px;border:0;border-radius:2px 0 0 2px;color:var(--vscode-button-foreground);background:var(--vscode-button-background);font:inherit;cursor:pointer}.commit:hover,.chevron:hover{background:var(--vscode-button-hoverBackground)}.chevron{width:27px;border:0;border-left:1px solid color-mix(in srgb,var(--vscode-button-foreground) 35%,transparent);border-radius:0 2px 2px 0;color:var(--vscode-button-foreground);background:var(--vscode-button-background);cursor:pointer}.menu{display:none;position:absolute;z-index:20;right:0;top:27px;min-width:190px;padding:4px;background:var(--vscode-menu-background);color:var(--vscode-menu-foreground);border:1px solid var(--vscode-menu-border);box-shadow:0 2px 8px var(--vscode-widget-shadow)}.menu.open{display:block}.menu-item{padding:5px 8px;cursor:pointer}.menu-item:hover{background:var(--vscode-menu-selectionBackground);color:var(--vscode-menu-selectionForeground)}.section{margin:8px -8px 0}.section-title{height:25px;display:flex;align-items:center;padding:0 9px;cursor:pointer}.section-title:hover{background:var(--vscode-list-hoverBackground)}.twisty{width:16px}.count{margin-left:auto;min-width:20px;padding:1px 6px;text-align:center;border-radius:10px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground);font-size:11px}.changes.collapsed{display:none}.change{height:23px;display:flex;align-items:center;padding:0 9px 0 19px;cursor:pointer;white-space:nowrap}.change:hover{background:var(--vscode-list-hoverBackground)}.more{display:none;border:0;background:transparent;color:var(--vscode-foreground);cursor:pointer;padding:0 4px;margin-left:3px}.change:hover .more{display:block}.more:hover{background:var(--vscode-toolbar-hoverBackground)}.file-icon{width:18px;color:var(--vscode-symbolIcon-fileForeground)}.name{overflow:hidden;text-overflow:ellipsis}.folder{margin-left:5px;color:var(--vscode-descriptionForeground);overflow:hidden;text-overflow:ellipsis}.status{margin-left:auto;padding-left:7px;font-weight:600}.status.A{color:var(--vscode-gitDecoration-addedResourceForeground)}.status.M{color:var(--vscode-gitDecoration-modifiedResourceForeground)}.status.D{color:var(--vscode-gitDecoration-deletedResourceForeground)}.deleted .name{text-decoration:line-through}.empty,.error{padding:12px 19px;color:var(--vscode-descriptionForeground);line-height:1.45}.error{color:var(--vscode-errorForeground)}.toolbar{display:flex;gap:2px;margin-top:7px}.tool{border:0;background:transparent;color:var(--vscode-foreground);padding:3px 7px;cursor:pointer;border-radius:3px}.tool:hover{background:var(--vscode-toolbar-hoverBackground)}.context{position:fixed;top:0;left:0}.busy{opacity:.55;pointer-events:none}
</style></head><body><div id="app"><div class="composer"><textarea id="message" class="message" rows="1" placeholder="Message (Ctrl+Enter para criar commit JW)"></textarea><div class="action-wrap"><button id="commit" class="commit">✓&nbsp; Commit</button><button id="chevron" class="chevron">⌄</button><div id="actions" class="menu"><div class="menu-item" data-mode="commit">✓&nbsp; Commit</div><div class="menu-item" data-mode="commitDeploy">☁&nbsp; Commit &amp; Deploy</div><div class="menu-item" data-command="jw.deployPreview">◉&nbsp; Simular deploy</div><div class="menu-item" data-command="jw.deploy">↑&nbsp; Executar deploy</div></div></div><div class="toolbar"><button class="tool" data-command="jw.deploy">☁ Deploy</button><button class="tool" id="refresh">↻ Atualizar</button><button class="tool" data-command="jw.openTerminal">⌘ Terminal</button></div></div><div class="section"><div id="sectionTitle" class="section-title"><span id="twisty" class="twisty">⌄</span><span>Changes</span><span id="count" class="count">0</span></div><div id="changes" class="changes"></div></div></div><div id="context" class="menu context"></div>
<script nonce="${nonce}">const vscode=acquireVsCodeApi(),app=document.getElementById('app'),input=document.getElementById('message'),changes=document.getElementById('changes'),count=document.getElementById('count'),actions=document.getElementById('actions'),context=document.getElementById('context');let state={changes:[]};const send=(m)=>vscode.postMessage(m);input.addEventListener('input',()=>send({type:'message',value:input.value}));input.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='Enter'){e.preventDefault();commit('commit')}});function commit(mode){send({type:'commit',mode,value:input.value})}document.getElementById('commit').onclick=()=>commit('commit');document.getElementById('chevron').onclick=e=>{e.stopPropagation();actions.classList.toggle('open')};document.getElementById('refresh').onclick=()=>send({type:'refresh'});document.querySelectorAll('[data-command]').forEach(el=>el.onclick=()=>send({type:'command',command:el.dataset.command}));document.querySelectorAll('[data-mode]').forEach(el=>el.onclick=()=>commit(el.dataset.mode));document.getElementById('sectionTitle').onclick=()=>{changes.classList.toggle('collapsed');document.getElementById('twisty').textContent=changes.classList.contains('collapsed')?'›':'⌄'};document.addEventListener('click',()=>{actions.classList.remove('open');context.classList.remove('open')});function menuAt(e,c){e.preventDefault();e.stopPropagation();context.textContent='';[['Abrir comparação','open'],['Adicionar arquivo ao .jwignore','ignoreFile'],['Adicionar pasta ao .jwignore','ignoreFolder'],['Abrir .jwignore','openIgnore'],['Copiar caminho','copyPath']].forEach(([label,type])=>{const item=document.createElement('div');item.className='menu-item';item.textContent=label;item.onclick=()=>send(type==='open'?{type,change:c}:type==='openIgnore'?{type}:{type,path:c.path});context.appendChild(item)});context.style.left=Math.min(e.clientX,innerWidth-220)+'px';context.style.top=Math.min(e.clientY,innerHeight-120)+'px';context.classList.add('open')}function render(){count.textContent=state.changes.length;changes.textContent='';if(!state.initialized){const el=document.createElement('div');el.className='empty';el.textContent='Projeto não inicializado. Use JW Deploy: Inicializar projeto.';changes.appendChild(el);return}if(state.error){const el=document.createElement('div');el.className='error';el.textContent=state.error;changes.appendChild(el);return}if(!state.changes.length){const el=document.createElement('div');el.className='empty';el.textContent='Nenhuma alteração pendente.';changes.appendChild(el);return}state.changes.forEach(c=>{const row=document.createElement('div');row.className='change '+(c.status==='D'?'deleted':'');const parts=c.path.split('/'),name=parts.pop(),folder=parts.join('/');row.innerHTML='<span class="file-icon">◇</span>';const n=document.createElement('span');n.className='name';n.textContent=name;row.appendChild(n);if(folder){const f=document.createElement('span');f.className='folder';f.textContent=folder;row.appendChild(f)}const s=document.createElement('span');s.className='status '+c.status;s.textContent=c.status;row.appendChild(s);const more=document.createElement('button');more.className='more';more.textContent='⋯';more.title='Ações JW';more.onclick=e=>menuAt(e,c);row.appendChild(more);row.ondblclick=()=>send({type:'open',change:c});row.oncontextmenu=e=>menuAt(e,c);changes.appendChild(row)})}window.addEventListener('message',e=>{const m=e.data;if(m.type==='state'){state=m;render()}if(m.type==='error'){state={initialized:true,changes:m.changes||[],error:m.message};render()}if(m.type==='busy')app.classList.toggle('busy',m.value);if(m.type==='clearMessage')input.value=''});send({type:'ready'});</script></body></html>`;
  }
}

module.exports = { JwPanelProvider, addIgnorePattern, folderPattern, ignorePatternMatches, isIgnoredPath, normalizeItemPath };
