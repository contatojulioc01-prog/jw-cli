const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

test('activate registra a barra lateral e todos os comandos principais', () => {
  const registered = new Map();
  const treeViews = [];
  const webviewViews = [];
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
    ThemeColor: class ThemeColor {},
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
        treeViews.push({ id, provider });
        return disposable;
      },
      registerWebviewViewProvider(id, provider) {
        webviewViews.push({ id, provider });
        return disposable;
      },
    },
    workspace: {
      workspaceFolders: undefined,
      getConfiguration: () => ({ get: (_key, fallback) => fallback }),
      registerTextDocumentContentProvider: () => disposable,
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
    assert.ok(treeViews.some((item) => item.id === 'jw.graphView'));
    assert.ok(webviewViews.some((item) => item.id === 'jw.changesView'));
    for (const command of [
      'jw.openSetupStudio', 'jw.configureServers', 'jw.initializeProject', 'jw.status', 'jw.diff',
      'jw.commit', 'jw.deployPreview', 'jw.deploy', 'jw.history',
      'jw.testConnection', 'jw.restore', 'jw.prune', 'jw.scm.refresh',
      'jw.scm.commit', 'jw.scm.commitAndPush', 'jw.scm.push', 'jw.scm.openChange',
      'jw.graph.refresh', 'jw.graph.showCommit',
      'jw.panel.commit', 'jw.ignoreFile', 'jw.ignoreFolder', 'jw.openIgnore',
    ]) {
      assert.equal(registered.has(command), true, `comando não registrado: ${command}`);
    }
    assert.ok(context.subscriptions.length >= registered.size);
  } finally {
    Module._load = originalLoad;
  }
});
