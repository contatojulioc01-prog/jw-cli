const assert = require('node:assert/strict');
const test = require('node:test');
const { buildLinuxCommand, buildWindowsCommand, createBackup } = require('../src/lib/backup');

test('createBackup rejeita qualquer formato diferente de tar.gz', async () => {
  const client = {
    fileExists: async () => false,
  };
  const config = {
    remote: { protocol: 'ssh', os: 'linux', remotePath: '/home/ti/teste2' },
    backup: { folder: 'BKP', format: 'zip' },
  };

  await assert.rejects(
    () => createBackup(client, config),
    /formato de backup não suportado: zip/,
  );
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

test('buildLinuxCommand limita o tar ao diretório publicado', () => {
  const config = {
    remote: { remotePath: '/apps/prod' },
    backup: { folder: 'BKP', format: 'tar.gz' },
  };
  const cmd = buildLinuxCommand(
    config, 'backup.tar.gz', '/apps/prod/BKP/_list.txt', '/apps/prod/api-prod',
  );
  assert.match(cmd, /-C '\/apps\/prod\/api-prod'/);
  assert.ok(cmd.includes('-T'), 'deve incluir somente a lista do deployPath');
});

test('buildWindowsCommand com lista usa -T para tar', () => {
  const config = {
    remote: { remotePath: 'C:\\apps\\prod' },
    backup: { folder: 'BKP', format: 'tar.gz' },
  };
  const cmd = buildWindowsCommand(
    config, 'backup.tar.gz', 'C:\\apps\\prod\\BKP\\_list.txt', 'C:\\apps\\prod\\api-prod',
  );
  const script = Buffer.from(cmd.split(' ').at(-1), 'base64').toString('utf16le');
  assert.ok(script.includes('-T'), 'deve usar -T para lista de arquivos');
  assert.ok(script.includes('-C'), 'deve definir a raiz publicada');
  assert.ok(script.includes('api-prod'), 'deve compactar a pasta publicada');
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
    uploadFile: async (src, remotePath) => uploads.push({ src, remotePath }),
    disconnect: async () => {},
  };
  const config = {
    remote: { protocol: 'ssh', os: 'linux', remotePath: '/apps/prod' },
    backup: { folder: 'BKP', format: 'tar.gz' },
  };

  await createBackup(client, config, {
    sourceRoot: '/apps/prod/api-prod',
    fileList: ['api.dll', 'web.config'],
    now: () => new Date(2026, 7, 26, 12, 0, 0),
  });

  // deve ter feito mkdir e depois enviado o arquivo de lista
  assert.ok(execCommands.some((cmd) => cmd.includes('mkdir')), 'deve criar pasta de backup');
  assert.equal(uploads.length, 1, 'deve ter enviado exatamente o arquivo de lista');
  assert.equal(uploads[0].src.toString(), 'api.dll\nweb.config\n');
  // o comando de backup deve usar -T (lista)
  const tarCmd = execCommands.find((cmd) => cmd.includes('tar') && cmd.includes('-T'));
  assert.ok(tarCmd, 'deve executar tar com -T para backup seletivo');
  assert.ok(!tarCmd.includes(' . '), 'não deve compactar diretório inteiro');
});
