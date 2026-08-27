const assert = require('node:assert/strict');
const test = require('node:test');
const { buildLinuxCommand, buildWindowsCommand, createBackup } = require('../src/lib/backup');

test('createBackup gera backup vazio quando zip retorna código 12', async () => {
  const uploads = [];
  const client = {
    fileExists: async () => false,
    execCommand: async () => ({ code: 12, stdout: '', stderr: '' }),
    list: async () => [],
    uploadFile: async (localPath, remotePath) => uploads.push({ localPath, remotePath }),
  };
  const config = {
    remote: { protocol: 'ssh', os: 'linux', remotePath: '/home/ti/teste2' },
    backup: { folder: 'BKP', format: 'zip' },
  };

  const backup = await createBackup(client, config, { now: () => new Date(2026, 7, 26, 12, 0, 0) });

  assert.equal(backup, '/home/ti/teste2/BKP/backup_20260826_120000.zip');
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].remotePath, backup);
});

test('buildLinuxCommand com lista usa tar -T', () => {
  const config = {
    remote: { remotePath: '/apps/prod' },
    backup: { folder: 'BKP', format: 'tar.gz' },
  };
  const cmd = buildLinuxCommand(config, 'backup.tar.gz', '/apps/prod/BKP/_list.txt');
  assert.ok(cmd.includes('-T'), 'deve usar -T para lista de arquivos');
  assert.ok(cmd.includes('_list.txt'), 'deve referenciar o arquivo de lista');
  assert.ok(!cmd.includes(' . '), 'não deve compactar o diretório inteiro');
});

test('buildLinuxCommand com lista usa zip -@', () => {
  const config = {
    remote: { remotePath: '/apps/prod' },
    backup: { folder: 'BKP', format: 'zip' },
  };
  const cmd = buildLinuxCommand(config, 'backup.zip', '/apps/prod/BKP/_list.txt');
  assert.ok(cmd.includes('zip -@'), 'deve usar zip -@ para ler da lista');
  assert.ok(!cmd.includes(' . '), 'não deve compactar o diretório inteiro');
});

test('buildWindowsCommand com lista usa -T para tar', () => {
  const config = {
    remote: { remotePath: 'C:\\apps\\prod' },
    backup: { folder: 'BKP', format: 'tar.gz' },
  };
  const cmd = buildWindowsCommand(config, 'backup.tar.gz', 'C:\\apps\\prod\\BKP\\_list.txt');
  const script = Buffer.from(cmd.split(' ').at(-1), 'base64').toString('utf16le');
  assert.ok(script.includes('-T'), 'deve usar -T para lista de arquivos');
  assert.ok(!script.includes('-C $root .'), 'não deve compactar o diretório inteiro');
});

test('createBackup com lista vazia cria backup inicial vazio (primeiro push)', async () => {
  const uploads = [];
  const client = {
    fileExists: async () => false,
    execCommand: async () => ({ code: 0 }),
    list: async () => [],
    uploadFile: async (localPath, remotePath) => uploads.push({ localPath, remotePath }),
  };
  const config = {
    remote: { protocol: 'ssh', os: 'linux', remotePath: '/apps/prod' },
    backup: { folder: 'BKP', format: 'tar.gz' },
  };

  const backup = await createBackup(client, config, {
    fileList: [],
    now: () => new Date(2026, 7, 26, 12, 0, 0),
  });

  assert.equal(backup, '/apps/prod/BKP/backup_20260826_120000.tar.gz');
  // deve ter criado o arquivo de backup local vazio e enviado
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].remotePath, backup);
});

test('createBackup com lista de arquivos envia arquivo de lista e executa comando seletivo', async () => {
  const uploads = [];
  const execCommands = [];
  const client = {
    fileExists: async () => false,
    execCommand: async (cmd) => { execCommands.push(cmd); return { code: 0 }; },
    uploadFile: async (src, remotePath) => uploads.push({ remotePath }),
    disconnect: async () => {},
  };
  const config = {
    remote: { protocol: 'ssh', os: 'linux', remotePath: '/apps/prod' },
    backup: { folder: 'BKP', format: 'tar.gz' },
  };

  await createBackup(client, config, {
    fileList: ['/apps/prod/api-prod/api.dll', '/apps/prod/api-prod/web.config'],
    now: () => new Date(2026, 7, 26, 12, 0, 0),
  });

  // deve ter feito mkdir e depois enviado o arquivo de lista
  assert.ok(execCommands.some((cmd) => cmd.includes('mkdir')), 'deve criar pasta de backup');
  assert.equal(uploads.length, 1, 'deve ter enviado exatamente o arquivo de lista');
  // o comando de backup deve usar -T (lista)
  const tarCmd = execCommands.find((cmd) => cmd.includes('tar') && cmd.includes('-T'));
  assert.ok(tarCmd, 'deve executar tar com -T para backup seletivo');
  assert.ok(!tarCmd.includes(' . '), 'não deve compactar diretório inteiro');
});
