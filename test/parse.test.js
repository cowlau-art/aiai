// The checker: what it reads, what it refuses, and what it asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFix, build, parse, restate } from '../src/index.js';
import { clean } from '../src/solidity.js';
import { randomDeal, rng } from './random.js';

// What was typed, and what it's read as.
const reads = [
  [
    'Pay Ana $500 when the design is approved, or refund it after 30 days.',
    'You pay Ana $500 when the design is approved. You approve. Refund you after 30 days.',
  ],
  [
    'Ben pays $2k to Ana once Cara signs off on the kitchen. Refund Ben after 6 months.',
    'Ben pays Ana $2,000 when Cara signs off on the kitchen. Cara approves. Refund Ben after 6 months.',
  ],
  [
    'Pay Ana $300 when the logo is approved by Cara, then $200 when the files arrive, or refund me after two weeks',
    'You pay Ana $300 when the logo is approved by Cara, then $200 when the files arrive. Cara approves. Refund you after 2 weeks.',
  ],
  [
    'The buyer pays the seller 2 ETH when the title is transferred. The agent approves. Refund the buyer after 45 days.',
    'The buyer pays the seller 2 ETH when the title is transferred. The agent approves. Refund the buyer after 45 days.',
  ],
  [
    'I’ll pay Ana $1.5k when done. Refund after 5 days',
    'You pay Ana $1,500 when done. You approve. Refund you after 5 days.',
  ],
  ['Split revenue 70/30 between Ana and Ben in ETH', 'Split every payment 70% to Ana and 30% to Ben, in ETH.'],
  [
    'Split every payment equally between Ana, Ben and Cy',
    'Split every payment equally between Ana, Ben and Cy, in USDC.',
  ],
  [
    'Split every payment equally between Ana, Ben and Cy, in $',
    'Split every payment equally between Ana, Ben and Cy, in USDC.',
  ],
  [
    'Vest 10,000 USDC to Ana over 4 years with a 1 year cliff. I can cancel anytime.',
    'You vest $10,000 to Ana over 4 years with a 1 year cliff. You can cancel.',
  ],
  ['Pay my landlord 0.5 ETH every month for 1 year', 'You pay the landlord 0.5 ETH every month 12 times.'],
  ['Pay Ana $500 after 30 days', 'You pay Ana $500 after 30 days.'],
];
for (const [text, want] of reads)
  test(`reads: ${text}`, () => {
    const { readback, issues } = build(text);
    assert.equal(readback, want, JSON.stringify(issues));
  });

const refuses = [
  ['Don’t pay Ana $500 when done. Refund after 3 days', /Don’t/],
  ['Never pay Ana $500 when done. Refund after 3 days', /Never/],
  ['Pay Ana $500 when done and pay Ben $200 when done. Refund after 3 days', /one person/],
  ['Pay Ana $500 when done, then Ben $200 when done. Refund after 3 days', /one person/],
  ['Pay Ana $500 plus 5% interest every month for 12 months', /interest/],
  ['Pay Ana $500 when the work is done within 10 days. Refund after 30 days', /time limit/],
  ['Pay Ana $500 when the design is approved unless Ben objects. Refund after 5 days', /exception/],
  ['Pay Ana $500 when done. Refund within 30 days', /Refund within/],
  ['Pay Ana $500 when done. Refund Ben after 30 days', /goes back to whoever paid/],
  ['Pay Ana $500 and 1 ETH when done. Refund after 3 days', /\$500/],
  ['Pay Ana $500 when done, 1 ETH when live. Refund after 3 days', /one currency/],
  ['Pay Ana 1,00 USDC when done. Refund after 3 days', /comma/],
  ['Pay Ana $0.0000001 when done. Refund after 3 days', /decimal/],
  ['Pay Ana $0 when done. Refund after 3 days', /more than zero/],
  ['Pay me $500 when done. Refund after 3 days', /same/],
  ['Split 60% to Ana and 30% to Ben', /90%/],
  ['Split 50% to Ana and 50% to Ana', /twice/],
  ['Pay Ana $5 every week for 1 month', /whole number/],
  ['Pay Ana $500 every month for 12 months. Ana can cancel', /Only the payer/],
  ['Vest $100 to Ana over 1 year with a 2 year cliff', /cliff is longer/],
  ['Pay Ana $500 after 30 days if it rains', /./],
  ['hello', /someone to pay/],
];
for (const [text, why] of refuses)
  test(`refuses: ${text}`, () => {
    const { ok, code, issues } = build(text);
    assert.equal(ok, false);
    assert.equal(code, undefined);
    const errors = issues.filter(({ level }) => level === 'error').map(issue => issue.text);
    assert.match(errors.join(' '), why);
  });

const questionIn = ({ issues }) => issues.find(({ level }) => level === 'question');
test('asks about missing terms, and each suggested answer finishes the deal', () => {
  for (const text of [
    'Pay Ana $500 when the design is approved.',
    'Pay Ana $200 weekly',
    'Pay Ana $500',
    'Vest $900 to Ana',
  ])
    for (const fix of questionIn(parse(text)).fixes) {
      let answered = applyFix(text, fix);
      const next = questionIn(build(answered)); // “when approved” leads to one more question, the refund date
      if (next) answered = applyFix(answered, next.fixes[0]);
      const { ok, issues } = build(answered);
      assert.ok(ok, `${answered} ${JSON.stringify(issues)}`);
    }
});

test('2,000 random deals survive the round trip through plain English', () => {
  const dice = rng(7);
  for (let i = 0; i < 2000; i++) {
    const deal = randomDeal(dice);
    const text = restate(deal);
    const back = parse(text);
    assert.ok(back.ok, `${text}\n${JSON.stringify(back.issues)}`);
    assert.deepEqual(back.deal, deal, text);
  }
});

test('typed words can’t break out of a comment or a string', () => {
  for (const evil of [
    'done"; selfdestruct(payable(msg.sender)); //',
    'done */ contract X {} /*',
    'done\n} contract X {',
    'done \\',
    'done \u202e\u2028 x',
  ]) {
    assert.doesNotMatch(clean(evil), /["\\\n\r\u2028\u202e]|\*\/|\/\*|\/\//);
    const { ok, code } = build(`Pay Ana $5 when ${evil}. Refund after 3 days`);
    if (ok) assert.equal(code.match(/^contract /gm).length, 1);
  }
});

test('odd input never throws', () => {
  const dice = rng(3);
  const WORDS = [
    ['Pay', 'Ana', '$500', '%', '60%', 'to', 'when', 'refund', 'after', '30 days', '.', ',', 'split', 'vest', 'over'],
    ['every month', 'cancel', '((', '\\', '“', '0 days', 'and', 'then', 'ETH', '1e9', '/', 'Ben pays'],
  ].flat();
  for (let i = 0; i < 5000; i++) build(Array.from({ length: dice.int(0, 14) }, () => dice.pick(WORDS)).join(' '));
});

test('a refund tacked onto the condition is refused, not guessed at', () => {
  for (const tail of ['Ben gets refund', 'he gets a refund', 'Zoe gets her refund']) {
    const { ok, issues } = parse(`Zoe pays Ben $900 when the video is edited, ${tail} after 20 days`);
    assert.equal(ok, false, tail);
    assert.ok(
      issues.some(issue => issue.level === 'error'),
      tail,
    );
  }
  assert.ok(parse('Zoe pays Ben $900 when Ben gets the keys. Refund after 20 days.').ok);
  assert.ok(parse('Zoe pays Ben $900 when the house is his. Refund after 20 days.').ok);
});
