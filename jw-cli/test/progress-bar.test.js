const assert = require('node:assert/strict');
const test = require('node:test');
const { ProgressBar } = require('../src/lib/progress-bar');

test('ProgressBar mostra percentual, quantidade e conclui em uma nova linha', () => {
  const writes = [];
  const stream = { isTTY: true, write: (value) => writes.push(value) };
  const progress = new ProgressBar('Commit', { stream, enabled: true, width: 10 });

  progress.start(4);
  progress.update(2);
  progress.finish();

  const output = writes.join('');
  assert.match(output, /Commit \[#####-----\] 50% \(2\/4\)/);
  assert.match(output, /Commit \[##########\] 100% \(4\/4\)/);
  assert.ok(output.endsWith('\n'));
});

test('ProgressBar permanece silenciosa fora de um terminal interativo', () => {
  const writes = [];
  const progress = new ProgressBar('Push', {
    stream: { isTTY: false, write: (value) => writes.push(value) },
  });
  progress.start(1);
  progress.update(1);
  progress.finish();
  assert.deepEqual(writes, []);
});
