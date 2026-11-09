const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { runRollback } = require('../src/commands/rollback');

test('runRollback: reverte o servidor utilizando o backup anterior e atualiza o estado local', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-rollback-test-'));
  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
      deployPath: ['.'],
      remote: { protocol: 'ssh', host: 'test.local', port: 22, remotePath: '/apps/test' },
      backup: { folder: 'BKP' },
    }));

    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify({
      lastCommit: 'commit-2',
      commits: [
        { id: 'commit-1', message: 'primeiro commit', pushed: true, pushedTo: ['test.local'] },
        { id: 'commit-2', message: 'segundo commit', pushed: true, pushedTo: ['test.local'] },
      ],
      lastPush: {
        date: '2026-11-09T10:00:00Z',
        backupFile: 'backup_20261109_090000.tar.gz',
        commitIds: ['commit-2'],
      },
    }));

    let restoredTarget = null;
    const mockClient = {
      fileExists: async () => true,
      disconnect: async () => {},
      execCommand: async () => ({ code: 0 }),
    };

    const result = await runRollback({
      cwd: root,
      clientFactory: async () => mockClient,
      restorer: async (_client, _config, backupFile) => {
        restoredTarget = backupFile;
        return {
          restoredBackup: backupFile,
          safetyBackup: '/apps/test/BKP/backup_safety_20261109_100500.tar.gz',
        };
      },
    });

    assert.ok(restoredTarget.includes('backup_20261109_090000.tar.gz'), 'Deve restaurar o backup indicado no último push');
    assert.equal(result.restoredBackup, restoredTarget);

    // Verifica que o estado local foi revertido para o commit que sofreu rollback
    const updatedState = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
    const commit2 = updatedState.commits.find((c) => c.id === 'commit-2');
    assert.equal(commit2.pushed, false, 'Commit revertido deve ficar com pushed = false');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('runRollback: dryRun simula sem alterar arquivos ou estado', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-rollback-dryrun-'));
  try {
    await fs.mkdir(path.join(root, '.jwdata'), { recursive: true });
    await fs.writeFile(path.join(root, '.jw'), JSON.stringify({
      deployPath: ['.'],
      remote: { protocol: 'ssh', host: 'test.local', port: 22, remotePath: '/apps/test' },
      backup: { folder: 'BKP' },
    }));

    const initialState = {
      lastCommit: 'commit-1',
      commits: [{ id: 'commit-1', message: 'teste', pushed: true }],
      lastPush: { backupFile: 'backup_anterior.tar.gz', commitIds: ['commit-1'] },
    };
    await fs.writeFile(path.join(root, '.jwdata', 'state.json'), JSON.stringify(initialState));

    let restorerCalled = false;
    const mockClient = {
      fileExists: async () => true,
      disconnect: async () => {},
    };

    const result = await runRollback({
      cwd: root,
      dryRun: true,
      clientFactory: async () => mockClient,
      restorer: async () => { restorerCalled = true; },
    });

    assert.equal(result.dryRun, true);
    assert.equal(restorerCalled, false, 'Restorer não deve ser chamado em dry-run');

    const stateAfter = JSON.parse(await fs.readFile(path.join(root, '.jwdata', 'state.json'), 'utf8'));
    assert.deepEqual(stateAfter, initialState, 'Estado local não deve ser alterado em dry-run');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

