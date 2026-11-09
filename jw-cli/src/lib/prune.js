const { joinRemote } = require('./backup');

function parseDuration(value) {
  const match = /^(\d+)(h|d|w)$/i.exec(String(value));
  if (!match || Number(match[1]) <= 0) throw new Error('duração inválida; use formatos como 24h, 90d ou 12w');
  const multipliers = { h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000, w: 7 * 24 * 60 * 60 * 1000 };
  return Number(match[1]) * multipliers[match[2].toLowerCase()];
}

function parseBackupDate(fileName) {
  const match = /^backup_(?:safety_)?(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})\.(zip|tar\.gz)$/.exec(fileName);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)
    || date.getHours() !== Number(hour) || date.getMinutes() !== Number(minute) || date.getSeconds() !== Number(second)) return null;
  return date;
}

async function pruneBackups(remoteClient, config, olderThan = '7d', options = {}) {
  const age = parseDuration(olderThan);
  const nowValue = typeof options.now === 'function' ? options.now() : (options.now || new Date());
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue);
  const cutoff = new Date(now.getTime() - age);
  const backupDirectory = joinRemote(config.remote.remotePath, config.backup.folder);
  let entries;
  try {
    entries = await remoteClient.list(backupDirectory);
  } catch (error) {
    if (error.code === 2 || error.code === 550 || error.code === 'ENOENT' || error.code === '550') {
      return { candidates: [], deleted: [], cutoff, totalFound: 0, kept: 0 };
    }
    throw error;
  }

  // Identifica todos os backups válidos ordenados do mais antigo para o mais recente
  const validBackups = entries
    .filter((entry) => entry.type !== 'directory')
    .map((entry) => ({ entry, date: parseBackupDate(entry.name) }))
    .filter(({ date }) => date !== null)
    .sort((left, right) => left.date - right.date);

  // Regra mandatória: sempre manter pelo menos 1 backup na pasta (o mais recente).
  // Caso haja apenas 1 backup e ele tenha mais de 7 dias, NÃO é excluído;
  // só poderá ser excluído após a geração de um novo backup.
  const minKeep = options.keepAtLeast !== undefined ? Math.max(0, options.keepAtLeast) : 1;
  const eligibleCount = Math.max(0, validBackups.length - minKeep);
  const eligible = validBackups.slice(0, eligibleCount);

  const candidates = eligible
    .filter(({ date }) => date < cutoff)
    .map(({ entry }) => joinRemote(backupDirectory, entry.name));

  const deleted = [];
  if (!options.dryRun) {
    for (const remotePath of candidates) {
      await remoteClient.deleteFile(remotePath);
      deleted.push(remotePath);
    }
  }

  return {
    candidates,
    deleted,
    cutoff,
    totalFound: validBackups.length,
    kept: validBackups.length - deleted.length,
  };
}

module.exports = { parseBackupDate, parseDuration, pruneBackups };
