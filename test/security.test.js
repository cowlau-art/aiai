// What the chatbot's address does with visitors it shouldn't trust.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chat } from '../worker/chat.js';

const HOME = 'https://x.test';
const status = async (options, env = {}) => {
  const AI = { run: () => assert.fail('the model should not have been asked') };
  const response = await chat(new Request(`${HOME}/api/aiai`, options), { AI, ...env });
  return response.status;
};
const post = (body, origin = HOME) => ({ method: 'POST', body, headers: origin ? { origin } : {} });

test('security: only this site can reach the AI', async () => {
  assert.equal(await status({ method: 'GET' }), 405);
  assert.equal(await status(post('{"message":"hi"}', 'https://evil.test')), 403);
  assert.equal(await status(post('{"message":"hi"}', 'https://x.test.evil.test')), 403);
  assert.equal(await status(post('{"message":"hi"}', 'null')), 403);
  assert.equal(await status(post('{"message":"hi"}', null)), 403);
});

test('security: junk never reaches the model', async () => {
  for (const body of ['', 'nope', 'null', '[]', '3', '{}', '{"message":"   "}'])
    assert.equal(await status(post(body)), 400);
  assert.equal(await status(post(JSON.stringify({ message: 'a'.repeat(30_000) }))), 413);
});

test('security: a visitor who sends too many messages is told to slow down', async () => {
  const CHAT_LIMIT = { limit: async () => ({ success: false }) };
  assert.equal(await status(post('{"message":"hi"}'), { CHAT_LIMIT }), 429);
});
