const http = require('http');
const https = require('https');
const { logInfo, logWarn, logError } = require('./logger');

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeHttpRequest(url, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    try {
      const parsedUrl = new URL(url);
      const client = parsedUrl.protocol === 'https:' ? https : http;

      const req = client.get(
        url,
        {
          timeout: timeoutMs,
          headers: { 'User-Agent': 'JW-Deploy-HealthCheck/1.0' },
        },
        (res) => {
          // Consumir dados para liberar socket
          res.resume();
          resolve({ status: res.statusCode });
        }
      );

      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Timeout de ${timeoutMs}ms excedido na requisição para ${url}`));
      });

      req.on('error', (err) => {
        reject(err);
      });
    } catch (err) {
      reject(err);
    }
  });
}

async function runSshCurlCheck(client, url, timeoutSeconds = 10) {
  const safeUrl = String(url).replace(/"/g, '\\"');
  // Usar curl no servidor para checar URLs locais tipo http://127.0.0.1:port ou localhost
  const command = `curl -s -o /dev/null -w "%{http_code}" -m ${timeoutSeconds} "${safeUrl}"`;
  const result = await client.execCommand(command);

  if (!result) {
    throw new Error('Nenhuma resposta retornada na checagem remota do Health Check via SSH.');
  }

  const output = String(result.stdout || '').trim();
  const statusCode = parseInt(output, 10);

  if (isNaN(statusCode)) {
    const errorDetails = String(result.stderr || result.stdout || '').trim();
    throw new Error(`Falha ao checar URL remotamente via curl${errorDetails ? `: ${errorDetails}` : ''}`);
  }

  return { status: statusCode };
}

async function performHealthCheck(client, config, options = {}) {
  const healthConfig = config.healthCheck || options.healthCheck;
  if (!healthConfig || healthConfig.enabled === false) {
    return { ok: true, skipped: true };
  }

  const url = healthConfig.url;
  if (!url) {
    throw new Error('Health Check ativado, mas nenhuma URL foi configurada no arquivo .jw.');
  }

  const expectedStatus = Number(healthConfig.expectedStatus || 200);
  const timeoutSeconds = Number(healthConfig.timeoutSeconds || 10);
  const maxRetries = Number(healthConfig.maxRetries || 3);
  const retryIntervalSeconds = Number(healthConfig.retryIntervalSeconds || 2);
  const autoRollback = healthConfig.autoRollback !== false;
  const runner = options.requestRunner;

  logInfo(`Executando Health Check pós-deploy em: ${url}`);

  let lastStatus = null;
  let lastError = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      let response;
      if (runner) {
        response = await runner(url, { timeoutSeconds, attempt });
      } else if (
        client &&
        typeof client.execCommand === 'function' &&
        (url.includes('127.0.0.1') || url.includes('localhost'))
      ) {
        response = await runSshCurlCheck(client, url, timeoutSeconds);
      } else {
        response = await makeHttpRequest(url, timeoutSeconds * 1000);
      }

      lastStatus = response && response.status;
      if (lastStatus === expectedStatus) {
        logInfo(`Health Check OK (Status ${lastStatus}) na tentativa ${attempt}/${maxRetries}.`);
        return { ok: true, status: lastStatus, attempts: attempt };
      }

      logWarn(`Tentativa ${attempt}/${maxRetries}: Status recebido ${lastStatus} (Esperado: ${expectedStatus}).`);
    } catch (err) {
      lastError = err;
      logWarn(`Tentativa ${attempt}/${maxRetries} falhou: ${err.message}`);
    }

    if (attempt < maxRetries) {
      const sleepMs = (options.sleepMs !== undefined ? options.sleepMs : retryIntervalSeconds * 1000);
      await wait(sleepMs);
    }
  }

  const errorMsg = `Health Check falhou após ${maxRetries} tentativas. Status final: ${lastStatus || 'sem resposta'} (Esperado: ${expectedStatus}). Motivo: ${lastError ? lastError.message : 'Status HTTP incorreto'}`;
  logError(errorMsg);

  const failure = new Error(errorMsg);
  failure.healthCheckFailed = true;
  failure.autoRollback = autoRollback;
  failure.lastStatus = lastStatus;
  throw failure;
}

module.exports = {
  makeHttpRequest,
  runSshCurlCheck,
  performHealthCheck,
};

