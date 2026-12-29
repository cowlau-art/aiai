import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXAMPLES, render } from '../contracts/build.js';
import { invented } from '../src/guard.js';
import { readAnswer } from '../worker/chat.js';
import { parse } from '../src/index.js';
import { chat } from '../worker/chat.js';
import { ENERGY, FORMS, SYSTEM } from '../src/prompt.js';
import { handoff, unwrap } from '../src/handoff.js';
import { SCENARIOS, SIMPLE } from '../src/scenarios.js';
import { fact, price } from '../src/oracle.js';
import { solidity } from '../src/index.js';
import { compileAll } from './chain.js';

for (const [file, text] of Object.entries(EXAMPLES))
  test(`${file} matches the generator`, () =>
    assert.equal(readFileSync(new URL('../contracts/' + file, import.meta.url), 'utf8'), render(text)));

test('every example sentence the AI is shown is one the checker accepts', () => {
  const shown = [...SYSTEM.matchAll(/"((?:Ben|I|Mike|Split|The client) [^"]+\.)"/g)].map(m => m[1]);
  assert.ok(shown.length >= 6);
  for (const s of shown) {
    const r = parse(s),
      errors = r.issues.filter(i => i.level === 'error');
    assert.deepEqual(errors, [], s);
  }
});

test('flags numbers the AI made up, and only those', () => {
  assert.deepEqual(invented('I pay Ana $500 when done. Refund me after 30 days.', 'pay ana 500 bucks when done'), [30]);
  assert.deepEqual(invented('I pay Ana $2,000 every month 6 times.', '2k a month for six months'), []);
  assert.deepEqual(invented('I vest $1,500,000 to Ana over 4 years.', '1.5 million over four years'), []);
});

test('sums anyone would accept aren’t flagged', () => {
  for (const [d, t] of [
    ['I pay Ana $300 every month 6 times.', 'pay ana 300 a month for half a year'],
    [
      'Pay out if the flight delay is above 120 minutes. Cover ends after 7 days.',
      'more than 2 hours late, good for a week',
    ],
    ['The client pays me $1,000 when a, then $1,000 when b.', '2k, half now half later'],
  ])
    assert.deepEqual(invented(d, t), [], d);
  assert.deepEqual(invented('I get 7% of every resale.', 'i get 10% of resales'), [7]);
});

test('reads the AI’s answer even with extra words around it', () => {
  assert.deepEqual(readAnswer('Sure!\n```json\n{"deal":"","reply":"Hi {there}"}\n```'), {
    deal: '',
    reply: 'Hi {there}',
  });
  assert.equal(readAnswer('no json here'), null);
});

test('every form the AI is taught, and every deal on the shelf, is accepted and compiles', () => {
  for (const t of [...Object.values(FORMS), ...SCENARIOS.map(x => x.text)]) {
    const r = parse(t);
    assert.ok(r.ok, t + JSON.stringify(r.issues));
    compileAll({ 'a.sol': solidity(r.deal) });
  }
  assert.equal(SIMPLE.filter(([, t]) => parse(t).ok).length, SIMPLE.length - 1); // one is missing a refund date on purpose
});
test('the model network: five matching answers get through, and the middle price wins', () => {
  assert.equal(fact('a', 'b', { liars: 2 }).value, 'a');
  assert.equal(fact('a', 'b', { liars: 3 }).value, null);
  assert.equal(fact('a', 'b', { liars: 4 }).value, null);
  assert.equal(fact('a', 'b', { liars: 5 }).value, 'b');
  assert.equal(fact('a', 'b', { wrongSource: true }).value, 'b');
  assert.ok(price(3000, { liars: 3 }).value > 2990);
  assert.equal(price(3000, { liars: 4 }).value, 1);
});
test('the prompt for your own AI is complete, and its answer is read however it’s pasted', () => {
  for (const sys of [SYSTEM, ENERGY]) {
    const p = handoff(sys, { message: 'sell 5 tickets' });
    assert.match(p, /code block/);
    assert.match(p, /sell 5 tickets$/);
    assert.doesNotMatch(p, /JSON|deal empty/);
    assert.ok(p.length < 14000 && encodeURIComponent(p).length < 14000, String(encodeURIComponent(p).length));
  }
  assert.match(handoff(SYSTEM), /asking me what deal/);
  const d = 'I pay Ana $5 when it’s done. Refund me after 3 days.';
  for (const t of [
    d,
    `Here you go:\n\`\`\`\n${d}\n\`\`\`\nPaste that!`,
    `\`\`\`text\n${d.replace('. ', '.\n')}\n\`\`\``,
    `“${d}”`,
    `Deal: ${d}`,
    JSON.stringify({ deal: d, reply: 'ok' }),
  ])
    assert.equal(unwrap(t), d);
});
test('nothing here can spend the owner’s money on an AI', () =>
  assert.doesNotMatch(
    readFileSync(new URL('../worker/chat.js', import.meta.url), 'utf8'),
    /API_KEY|authorization|api\.(openai|anthropic)/i,
  ));
test('a number the person never said is sent back to the AI once', async () => {
  const said = [
      '{"deal":"I sell 100 tickets called Moo for $20 each. I get 7% of every resale.","reply":"a"}',
      '{"deal":"I sell 100 tickets called Moo for $20 each. I get 10% of every resale.","reply":"b"}',
    ],
    seen = [];
  const run = async (m, o) => {
    seen.push(o.messages[1].content);
    return { response: said[seen.length - 1] };
  };
  const r = await (
    await chat(
      new Request('https://x.test/api/aiai', {
        method: 'POST',
        headers: { origin: 'https://x.test' },
        body: JSON.stringify({ message: 'sell 100 tickets to moo at 20 bucks, i get 10% of resales' }),
      }),
      { AI: { run } },
    )
  ).json();
  assert.equal(seen.length, 2);
  assert.match(seen[1], /never said 7/);
  assert.match(r.deal, /10%/);
});
