const test = require('node:test');
const assert = require('node:assert/strict');
const { renderBanner, showInteractiveMenu } = require('../src/commands/menu');

test('menu: renderBanner executa sem erros', () => {
  assert.doesNotThrow(() => {
    renderBanner('0.1.1');
  });
});

test('menu: showInteractiveMenu exibe escolhas e aceita saída limpa', async () => {
  let promptCalled = false;
  const mockInquirer = {
    Separator: class {
      constructor(text) { this.text = text; }
    },
    prompt: async (questions) => {
      promptCalled = true;
      assert.equal(questions[0].name, 'action');
      return { action: 'exit' };
    },
  };

  await showInteractiveMenu({
    inquirer: mockInquirer,
    version: '0.1.1',
  });

  assert.equal(promptCalled, true);
});

