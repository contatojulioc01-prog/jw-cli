const assert = require('node:assert/strict');
const test = require('node:test');
const { buildQuestions } = require('../src/commands/init');

test('init seleciona SSH e senha por padrão', () => {
  const questions = buildQuestions();
  assert.equal(questions.find((question) => question.name === 'protocol').default, 'ssh');
  assert.equal(questions.find((question) => question.name === 'authType').default, 'password');
});
