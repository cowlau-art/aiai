import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXAMPLES, render } from '../contracts/build.js';
import { invented } from '../src/guard.js';
import { readAnswer } from '../worker/chat.js';
import { parse } from '../src/index.js';
import { SYSTEM } from '../worker/chat.js';

for (const [file, text] of Object.entries(EXAMPLES)) test(`${file} matches the generator`, () => assert.equal(readFileSync(new URL('../contracts/' + file, import.meta.url), 'utf8'), render(text)));

test('every example sentence the AI is shown is one the checker accepts', () => {
  const shown = [...SYSTEM.matchAll(/"((?:Ben|I|Mike|Split|The client) [^"]+\.)"/g)].map(m => m[1]);
  assert.ok(shown.length >= 6);
  for (const s of shown) { const r = parse(s), errors = r.issues.filter(i => i.level === 'error'); assert.deepEqual(errors, [], s); }
});

test('flags numbers the AI made up, and only those', () => {
  assert.deepEqual(invented('I pay Ana $500 when done. Refund me after 30 days.', 'pay ana 500 bucks when done'), [30]);
  assert.deepEqual(invented('I pay Ana $2,000 every month 6 times.', '2k a month for six months'), []);
  assert.deepEqual(invented('I vest $1,500,000 to Ana over 4 years.', '1.5 million over four years'), []);
});

test('reads the AI’s answer even with extra words around it', () => {
  assert.deepEqual(readAnswer('Sure!\n```json\n{"deal":"","reply":"Hi {there}"}\n```'), { deal: '', reply: 'Hi {there}' });
  assert.equal(readAnswer('no json here'), null);
});
