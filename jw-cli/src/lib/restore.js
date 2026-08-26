const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const unzipper = require('unzipper');
const tar = require('tar');
const { createBackup, isCommandUnavailable, joinRemote } = require('./backup');
const { readManifest } = require('./manifest');

function backupFormat(backupPath) {
  if (backupPath.endsWith('.tar.gz')) return 'tar.gz';
  if (backupPath.endsWith('.zip')) return 'zip';
  throw new Error('formato do backup não reconhecido; use .zip ou .tar.gz');
}

function shellQuote(value) {
  const quote = String.fromCharCode(39);
  const doubleQuote = String.fromCharCode(34);
  return `${quote}${String(value).split(quote).join(`${quote}${doubleQuote}${quote}${doubleQuote}${quote}`)}${quote}`;
}

function powerShellQuote(value) {
  const quote = String.fromCharCode(39);
  return `${quote}${String(value).split(quote).join(quote + quote)}${quote}`;
}

function assertSafeArchivePath(entryPath) {
  const normalized = String(entryPath).replace(/\\/g, '/');
  if (path.posix.isAbsolute(normalized) || /^[A-Za-z]:\//.test(normalized) || normalized.split('/').includes('..')) {
    throw new Error(`caminho inseguro dentro do backup: ${entryPath}`);
  }
}

async function resolveBackup(remoteClient, config, identifier) {
  const normalized = String(identifier).replace(/\\/g, '/');
  let backupReference;
  if (/\.(zip|tar\.gz)$/i.test(normalized)) {
    backupReference = normalized;
  } else {
    const manifest = await readManifest(remoteClient, config);
    const matches = manifest.deploys.filter((deploy) => deploy.id === identifier || deploy.id.startsWith(identifier));
    if (matches.length === 0) throw new Error(`backup/deploy não encontrado: ${identifier}`);
    if (matches.length > 1) throw new Error(`ID de deploy ambíguo: ${identifier}`);
    backupReference = matches[0].backupFile;
  }
  const root = config.remote.remotePath.replace(/\\/g, '/');
  const folder = config.backup.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const isAbsolute = path.posix.isAbsolute(backupReference) || /^[A-Za-z]:\//.test(backupReference);
  const absolute = isAbsolute
    ? path.posix.normalize(backupReference)
    : joinRemote(root, backupReference.includes('/') ? backupReference : `${folder}/${backupReference}`);
  const backupRoot = joinRemote(root, folder);
  const comparableAbsolute = config.remote.os === 'windows' ? absolute.toLowerCase() : absolute;
  const comparableRoot = config.remote.os === 'windows' ? backupRoot.toLowerCase() : backupRoot;
  if (comparableAbsolute !== comparableRoot && !comparableAbsolute.startsWith(`${comparableRoot}/`)) throw new Error('o backup solicitado está fora da pasta de backups configurada');
  backupFormat(absolute);
  if (!await remoteClient.fileExists(absolute)) throw new Error(`arquivo de backup não encontrado no servidor: ${absolute}`);
  return absolute;
}

function buildLinuxRestoreCommand(config, remoteBackup) {
  const root = config.remote.remotePath.replace(/\\/g, '/');
  const folder = config.backup.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const relativeBackup = path.posix.relative(root, remoteBackup);
  if (backupFormat(remoteBackup) === 'zip') {
    return `command -v unzip >/dev/null 2>&1 || { echo JW_TOOL_MISSING >&2; exit 127; }; cd ${shellQuote(root)} && unzip -tq ${shellQuote(relativeBackup)} >/dev/null && find . -mindepth 1 -maxdepth 1 ! -name ${shellQuote(folder)} -exec rm -rf -- {} + && unzip -oq ${shellQuote(relativeBackup)} -d .`;
  }
  return `command -v tar >/dev/null 2>&1 || { echo JW_TOOL_MISSING >&2; exit 127; }; cd ${shellQuote(root)} && tar -tzf ${shellQuote(relativeBackup)} >/dev/null && find . -mindepth 1 -maxdepth 1 ! -name ${shellQuote(folder)} -exec rm -rf -- {} + && tar -xzf ${shellQuote(relativeBackup)} -C .`;
}

function buildWindowsRestoreCommand(config, remoteBackup) {
  const root = config.remote.remotePath;
  const folder = config.backup.folder;
  const rootQuoted = powerShellQuote(root);
  const folderQuoted = powerShellQuote(folder);
  const backupQuoted = powerShellQuote(remoteBackup.replace(/\//g, '\\'));
  const setup = `$ErrorActionPreference='Stop'; $root=${rootQuoted}; $backup=${backupQuoted}; `;
  const clear = `Get-ChildItem -LiteralPath $root -Force | Where-Object { $_.Name -ne ${folderQuoted} } | Remove-Item -Recurse -Force; `;
  let script;
  if (backupFormat(remoteBackup) === 'zip') {
    script = `${setup}if (-not (Get-Command Expand-Archive -ErrorAction SilentlyContinue)) { Write-Error 'JW_TOOL_MISSING'; exit 127 }; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::OpenRead($backup).Dispose(); ${clear}Expand-Archive -LiteralPath $backup -DestinationPath $root -Force`;
  } else {
    script = `${setup}if (-not (Get-Command tar.exe -ErrorAction SilentlyContinue)) { Write-Error 'JW_TOOL_MISSING'; exit 127 }; tar.exe -tzf $backup | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'backup TAR.GZ inválido' }; ${clear}tar.exe -xzf $backup -C $root; if ($LASTEXITCODE -ne 0) { throw 'falha ao extrair backup' }`;
  }
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`;
}

async function removeRemoteContents(remoteClient, remoteDirectory, excludedFolder) {
  const entries = await remoteClient.list(remoteDirectory);
  for (const entry of entries) {
    if (entry.name === '.' || entry.name === '..' || entry.name === excludedFolder) continue;
    if (entry.name.includes('/') || entry.name.includes('\\') || path.posix.basename(entry.name) !== entry.name) throw new Error(`nome remoto inseguro: ${entry.name}`);
    const target = joinRemote(remoteDirectory, entry.name);
    if (entry.type === 'directory') {
      await removeRemoteContents(remoteClient, target, null);
      await remoteClient.deleteDirectory(target);
    } else {
      await remoteClient.deleteFile(target);
    }
  }
}

async function extractBackup(archivePath, destination) {
  await fs.mkdir(destination, { recursive: true });
  if (backupFormat(archivePath) === 'zip') {
    const archive = await unzipper.Open.file(archivePath);
    for (const entry of archive.files) assertSafeArchivePath(entry.path);
    await archive.extract({ path: destination });
  } else {
    await tar.t({
      file: archivePath,
      onentry(entry) {
        assertSafeArchivePath(entry.path);
        if (entry.type === 'SymbolicLink' || entry.type === 'Link') throw new Error(`link não permitido dentro do backup: ${entry.path}`);
      },
    });
    await tar.x({ file: archivePath, cwd: destination, preservePaths: false, strict: true });
  }
}

async function restoreLocally(remoteClient, config, remoteBackup) {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'jw-restore-'));
  const archivePath = path.join(temporaryRoot, path.posix.basename(remoteBackup));
  const extracted = path.join(temporaryRoot, 'extracted');
  try {
    await remoteClient.downloadFile(remoteBackup, archivePath);
    await extractBackup(archivePath, extracted);
    await removeRemoteContents(remoteClient, config.remote.remotePath, config.backup.folder);
    await remoteClient.uploadDirectory(extracted, config.remote.remotePath, (relativePath) => relativePath.split('/')[0] === config.backup.folder);
  } finally {
    await fs.rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function restoreBackup(remoteClient, config, identifier, options = {}) {
  const remoteBackup = await resolveBackup(remoteClient, config, identifier);
  const safetyBackup = await (options.backupCreator || createBackup)(remoteClient, config);
  if (config.remote.protocol === 'ssh') {
    const command = config.remote.os === 'windows'
      ? buildWindowsRestoreCommand(config, remoteBackup)
      : buildLinuxRestoreCommand(config, remoteBackup);
    try {
      const result = await remoteClient.execCommand(command);
      if (result.code === 0) return { restoredBackup: remoteBackup, safetyBackup, mode: 'remote' };
      if (!isCommandUnavailable(result)) throw new Error(`restauração remota falhou: ${result.stderr || `código ${result.code}`}`);
    } catch (error) {
      if (!isCommandUnavailable(error)) throw error;
    }
  }
  await restoreLocally(remoteClient, config, remoteBackup);
  return { restoredBackup: remoteBackup, safetyBackup, mode: 'local' };
}

module.exports = {
  backupFormat,
  assertSafeArchivePath,
  buildLinuxRestoreCommand,
  buildWindowsRestoreCommand,
  extractBackup,
  removeRemoteContents,
  resolveBackup,
  restoreBackup,
  restoreLocally,
};
