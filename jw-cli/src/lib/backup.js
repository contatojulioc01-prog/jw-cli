const fs = require('fs');
const fsPromises = require('fs/promises');
const os = require('os');
const path = require('path');
const archiverModule = require('archiver');

function createArchive(format, options) {
  if (typeof archiverModule === 'function') return archiverModule(format, options);
  if (archiverModule && typeof archiverModule.default === 'function') return archiverModule.default(format, options);
  if (format === 'zip' && archiverModule.ZipArchive) return new archiverModule.ZipArchive(options);
  if (format === 'tar' && archiverModule.TarArchive) return new archiverModule.TarArchive(options);
  throw new Error(`Formato de arquivo não suportado: ${format}`);
}
const { logWarn } = require('./logger');

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatTimestamp(date) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function joinRemote(...parts) {
  const normalized = parts.map((part) => String(part).replace(/\\/g, '/'));
  return path.posix.join(...normalized);
}

function shellQuote(value) {
  const singleQuote = String.fromCharCode(39);
  const doubleQuote = String.fromCharCode(34);
  const escapedQuote = `${singleQuote}${doubleQuote}${singleQuote}${doubleQuote}${singleQuote}`;
  return `${singleQuote}${String(value).split(singleQuote).join(escapedQuote)}${singleQuote}`;
}

function powerShellQuote(value) {
  const singleQuote = String.fromCharCode(39);
  return `${singleQuote}${String(value).split(singleQuote).join(singleQuote + singleQuote)}${singleQuote}`;
}

function buildLinuxCommand(config, backupName, listFilePath, sourceRoot = config.remote.remotePath) {
  const root = config.remote.remotePath.replace(/\\/g, '/');
  const folder = config.backup.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const destination = `${folder}/${backupName}`;
  if (listFilePath) {
    const listQ = shellQuote(listFilePath);
    const destQ = shellQuote(`${root}/${destination}`);
    const cleanQ = shellQuote(listFilePath);
    return `mkdir -p ${shellQuote(`${root}/${folder}`)} && tar -C ${shellQuote(sourceRoot)} -czf ${destQ} -T ${listQ} && rm -f ${cleanQ}`;
  }
  return `cd ${shellQuote(root)} && mkdir -p ${shellQuote(folder)} && tar --exclude=${shellQuote(`./${folder}`)} --exclude=${shellQuote(`./${folder}/*`)} -czf ${shellQuote(destination)} .`;
}

function buildWindowsCommand(config, backupName, listFilePath, sourceRoot = config.remote.remotePath) {
  const root = config.remote.remotePath;
  const backupDirectory = `${root.replace(/[\\/]+$/, '')}\\${config.backup.folder}`;
  const destination = `${backupDirectory}\\${backupName}`;
  const rootQuoted = powerShellQuote(root);
  const folderQuoted = powerShellQuote(config.backup.folder);
  const directoryQuoted = powerShellQuote(backupDirectory);
  const destinationQuoted = powerShellQuote(destination);
  const setup = `$ErrorActionPreference='Stop'; $root=${rootQuoted}; $backupDir=${directoryQuoted}; New-Item -ItemType Directory -Path $backupDir -Force | Out-Null; `;
  let script;
  if (listFilePath) {
    const listQ = powerShellQuote(listFilePath);
    script = `${setup}tar.exe -C ${powerShellQuote(sourceRoot)} -czf ${destinationQuoted} -T ${listQ}; Remove-Item -LiteralPath ${listQ} -Force`;
  } else {
    script = `${setup}tar.exe -czf ${destinationQuoted} --exclude=${folderQuoted} -C $root .`;
  }
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`;
}

function isCommandUnavailable(errorOrResult) {
  const code = errorOrResult && errorOrResult.code;
  const text = `${errorOrResult && errorOrResult.stderr || ''} ${errorOrResult && errorOrResult.message || ''}`.toLowerCase();
  return code === 127
    || code === 9009
    || code === 'ENOENT'
    || text.includes('command not found')
    || text.includes('not recognized as')
    || text.includes('commandnotfoundexception')
    || text.includes('não é reconhecido');
}

async function chooseBackup(remoteClient, config, initialDate) {
  const format = config.backup.format;
  for (let offset = 0; offset < 86400; offset += 1) {
    const date = new Date(initialDate.getTime() + offset * 1000);
    const name = `backup_${formatTimestamp(date)}.${format}`;
    const remotePath = joinRemote(config.remote.remotePath, config.backup.folder, name);
    if (!await remoteClient.fileExists(remotePath)) return { name, remotePath };
  }
  throw new Error('não foi possível gerar um nome único para o backup');
}

async function downloadRemoteDirectory(remoteClient, remoteDirectory, localDirectory, excludedRootFolder) {
  await fsPromises.mkdir(localDirectory, { recursive: true });
  const entries = await remoteClient.list(remoteDirectory);
  for (const entry of entries) {
    if (entry.name === '.' || entry.name === '..') continue;
    if (path.posix.basename(entry.name) !== entry.name || entry.name.includes('/') || entry.name.includes('\\')) {
      throw new Error(`nome remoto inseguro: ${entry.name}`);
    }
    if (excludedRootFolder && entry.name === excludedRootFolder) continue;
    const remoteEntry = joinRemote(remoteDirectory, entry.name);
    const localEntry = path.join(localDirectory, entry.name);
    if (entry.type === 'directory') {
      await downloadRemoteDirectory(remoteClient, remoteEntry, localEntry, null);
    } else {
      await remoteClient.downloadFile(remoteEntry, localEntry);
    }
  }
}

async function archiveDirectory(sourceDirectory, archivePath, format) {
  if (format !== 'tar.gz') throw new Error(`formato de backup não suportado: ${format}. Use tar.gz`);
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(archivePath);
    const archive = createArchive('tar', { gzip: true, gzipOptions: { level: 9 } });
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error); else resolve();
    };
    output.once('close', () => finish());
    output.once('error', finish);
    archive.once('error', finish);
    archive.pipe(output);
    archive.directory(sourceDirectory, false);
    archive.finalize().catch(finish);
  });
}

async function createLocalFallback(remoteClient, config, backup, options = {}) {
  const temporaryRoot = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'jw-backup-'));
  const contentDirectory = path.join(temporaryRoot, 'content');
  const archivePath = path.join(temporaryRoot, backup.name);
  try {
    const sourceRoot = options.sourceRoot || config.remote.remotePath;
    if (Array.isArray(options.fileList)) {
      await fsPromises.mkdir(contentDirectory, { recursive: true });
      for (const filePath of options.fileList) {
        const normalized = String(filePath).replace(/\\/g, '/');
        if (!normalized || path.posix.isAbsolute(normalized) || normalized.split('/').includes('..')) {
          throw new Error(`caminho inseguro na lista de backup: ${filePath}`);
        }
        const localPath = path.join(contentDirectory, ...normalized.split('/'));
        await fsPromises.mkdir(path.dirname(localPath), { recursive: true });
        await remoteClient.downloadFile(joinRemote(sourceRoot, normalized), localPath);
      }
    } else {
      await downloadRemoteDirectory(
        remoteClient,
        sourceRoot,
        contentDirectory,
        config.backup.folder,
      );
    }
    await archiveDirectory(contentDirectory, archivePath, config.backup.format);
    await remoteClient.uploadFile(archivePath, backup.remotePath);
    return backup.remotePath;
  } finally {
    await fsPromises.rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function createBackup(remoteClient, jwConfig, options = {}) {
  try {
    if (!jwConfig || !jwConfig.remote || !jwConfig.backup) throw new Error('configuração de backup incompleta no arquivo .jw');
    if (jwConfig.backup.format !== 'tar.gz') throw new Error(`formato de backup não suportado: ${jwConfig.backup.format}. Use tar.gz`);
    const backup = await chooseBackup(remoteClient, jwConfig, options.now ? options.now() : new Date());
    const fileList = options.fileList === undefined ? null : options.fileList.map((filePath) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (!normalized || path.posix.isAbsolute(normalized) || normalized.split('/').includes('..')) {
        throw new Error(`caminho inseguro na lista de backup: ${filePath}`);
      }
      return normalized;
    });

    // Se a lista de arquivos estiver vazia (primeiro push), cria backup vazio
    if (fileList && fileList.length === 0) {
      logWarn('Primeiro push: nenhum arquivo anterior para incluir no backup. Criando backup inicial vazio.');
      return await createLocalFallback(remoteClient, jwConfig, backup, { ...options, fileList });
    }

    if (jwConfig.remote.protocol === 'ssh') {
      let listFilePath = null;
      if (fileList) {
        // Enviar arquivo de lista temporário para o servidor
        const folder = jwConfig.backup.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        const root = jwConfig.remote.remotePath.replace(/\\/g, '/');
        listFilePath = joinRemote(root, folder, `_jw-backup-list-${Date.now()}.txt`);
        const listContent = fileList.join('\n') + '\n';
        const mkdirResult = await remoteClient.execCommand(
          jwConfig.remote.os === 'windows'
            ? `powershell -NoProfile -NonInteractive -Command "New-Item -ItemType Directory -Path ${powerShellQuote(`${jwConfig.remote.remotePath}\\${jwConfig.backup.folder}`)} -Force | Out-Null"`
            : `mkdir -p ${shellQuote(joinRemote(root, folder))}`,
        );
        if (mkdirResult && mkdirResult.code !== 0) throw new Error(`Falha ao criar pasta de backup: ${mkdirResult.stderr || mkdirResult.stdout}`);
        await remoteClient.uploadFile(
          Buffer.from(listContent),
          listFilePath,
        );
      }
      const command = jwConfig.remote.os === 'windows'
        ? buildWindowsCommand(jwConfig, backup.name, listFilePath, options.sourceRoot)
        : buildLinuxCommand(jwConfig, backup.name, listFilePath, options.sourceRoot);
      try {
        const result = await remoteClient.execCommand(command);
        if (result.code === 0) return backup.remotePath;
        if (!isCommandUnavailable(result)) {
          throw new Error(result.stderr || `comando remoto terminou com código ${result.code}`);
        }
        logWarn('Compactador indisponível no servidor; usando backup local como fallback.');
      } catch (error) {
        if (!isCommandUnavailable(error)) throw error;
        logWarn('Compactador indisponível no servidor; usando backup local como fallback.');
      }
    }

    return await createLocalFallback(remoteClient, jwConfig, backup, { ...options, fileList });
  } catch (error) {
    throw new Error(`Falha ao criar backup; push abortado: ${error.message}`);
  }
}

module.exports = {
  archiveDirectory,
  buildLinuxCommand,
  buildWindowsCommand,
  createBackup,
  downloadRemoteDirectory,
  formatTimestamp,
  isCommandUnavailable,
  joinRemote,
  powerShellQuote,
  shellQuote,
};
