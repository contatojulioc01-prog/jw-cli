const test = require('node:test');
const assert = require('node:assert/strict');
const { performHealthCheck } = require('../src/lib/health-check');

test('health-check: ignora se desativado ou ausente', async () => {
  const result1 = await performHealthCheck(null, {});
  assert.equal(result1.skipped, true);

  const result2 = await performHealthCheck(null, { healthCheck: { enabled: false } });
  assert.equal(result2.skipped, true);
});

test('health-check: aprova quando status bate na primeira tentativa', async () => {
  const config = {
    healthCheck: {
      url: 'http://127.0.0.1:3000/api/health',
      expectedStatus: 200,
      maxRetries: 3,
    },
  };

  const runner = async () => ({ status: 200 });

  const result = await performHealthCheck(null, config, { requestRunner: runner, sleepMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.attempts, 1);
});

test('health-check: recupera com retries se status inicial for 500 e depois 200', async () => {
  const config = {
    healthCheck: {
      url: 'http://127.0.0.1:3000/api/health',
      expectedStatus: 200,
      maxRetries: 3,
    },
  };

  let calls = 0;
  const runner = async () => {
    calls++;
    if (calls === 1) return { status: 503 };
    return { status: 200 };
  };

  const result = await performHealthCheck(null, config, { requestRunner: runner, sleepMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 2);
});

test('health-check: rejeita e marca para autoRollback se esgotar as tentativas', async () => {
  const config = {
    healthCheck: {
      url: 'http://127.0.0.1:3000/api/health',
      expectedStatus: 200,
      maxRetries: 2,
      autoRollback: true,
    },
  };

  const runner = async () => ({ status: 500 });

  await assert.rejects(
    () => performHealthCheck(null, config, { requestRunner: runner, sleepMs: 0 }),
    (err) => {
      assert.equal(err.healthCheckFailed, true);
      assert.equal(err.autoRollback, true);
      assert.equal(err.lastStatus, 500);
      return true;
    }
  );
});

