const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

test('activate registra a barra lateral e todos os comandos principais', () => {
  const registered = new Map();
  let treeView;
  class EventEmitter {
    constructor() {
      this.event = () => {};
    }
    fire() {}
  }
  const disposable = { dispose() {} };
  const vscode = {
    StatusBarAlignment: { Left: 1 },
    TreeItemCollapsibleState: { Expanded: 2, None: 0 },
    ThemeIcon: class ThemeIcon {},
    EventEmitter,
    ProgressLocation: { Notification: 15 },
    commands: {
      executeCommand: () => Promise.resolve(),
      registerCommand(id, handler) {
        registered.set(id, handler);
        return disposable;
      },
    },
    window: {
      createOutputChannel: () => ({ append() {}, appendLine() {}, clear() {}, dispose() {}, show() {} }),
      createStatusBarItem: () => ({ dispose() {}, show() {} }),
      registerTreeDataProvider(id, provider) {
        treeView = { id, provider };
        return disposable;
      },
    },
    workspace: {
      workspaceFolders: undefined,
      getConfiguration: () => ({ get: (_key, fallback) => fallback }),
      createFileSystemWatcher: () => ({
        ...disposable,
        onDidCreate() {},
        onDidChange() {},
        onDidDelete() {},
      }),
      onDidChangeWorkspaceFolders: () => disposable,
    },
  };
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (request === 'vscode') return vscode;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const extensionPath = require.resolve('../src/extension');
    delete require.cache[extensionPath];
    const extension = require('../src/extension');
    const context = { subscriptions: [] };
    extension.activate(context);
    assert.equal(treeView.id, 'jw.projectView');
    for (const command of [
      'jw.configureServers', 'jw.initializeProject', 'jw.status', 'jw.diff',
      'jw.commit', 'jw.deployPreview', 'jw.deploy', 'jw.history',
      'jw.testConnection', 'jw.restore', 'jw.prune',
    ]) {
      assert.equal(registered.has(command), true, `comando não registrado: ${command}`);
    }
    assert.ok(context.subscriptions.length >= registered.size);
  } finally {
    Module._load = originalLoad;
  }
});
