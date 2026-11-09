const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePm2Processes } = require('../src/commands/pm2');

test('pm2: parsePm2Processes extrai métricas estruturadas do JSON do PM2', () => {
  const rawJson = JSON.stringify([
    {
      pm_id: 0,
      name: 'api-prod',
      pm2_env: { status: 'online', restart_time: 3, pm_uptime: 1700000 },
      monit: { cpu: 12, memory: 65432100 },
    },
    {
      pm_id: 1,
      name: 'worker',
      pm2_env: { status: 'errored', restart_time: 14, pm_uptime: 0 },
      monit: { cpu: 0, memory: 0 },
    },
  ]);

  const list = parsePm2Processes(rawJson);
  assert.equal(list.length, 2);
  assert.equal(list[0].name, 'api-prod');
  assert.equal(list[0].status, 'online');
  assert.equal(list[0].cpu, 12);
  assert.equal(list[1].name, 'worker');
  assert.equal(list[1].status, 'errored');
});

