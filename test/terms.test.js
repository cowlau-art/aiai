// The term sheet can't leave things out: every function a person can press has to be a lever, and every lever has to
// exist in the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { solidity } from '../src/index.js';
import { KINDS } from '../src/kinds.js';
import { html, sheet, text } from '../src/terms.js';
import * as power from '../energy/agreement.js';
import { randomAgreement, randomDeal, randomProject, rng } from './random.js';

// "You pays" and the like, which a wrong verb would give.
const BAD_GRAMMAR = /\b(?:You|you) (?:pays|gets|puts|takes|keeps|has|is|approves|borrows|lends|closes|says)\b|\.\./;

function checkSheet(terms, code) {
  const levers = [...terms.keep, ...terms.breaks];
  const explained = new Set(levers.map(([, , fn]) => fn));
  const words = text(terms) + html(terms);
  assert.doesNotMatch(words, /undefined|NaN|\[object|null/, words);
  assert.doesNotMatch(words, BAD_GRAMMAR, words);
  for (const fn of explained) assert.ok(code.includes(`function ${fn}(`), `no function ${fn}`);
  for (const [, fn, modifiers] of code.matchAll(/ function (\w+)\([^)]*\) (external[^{]*)\{/g)) {
    if (/view|pure/.test(modifiers)) continue;
    // In a power agreement, run() only calls _hour() in a loop, and the sheet explains the hour.
    const isExplained = explained.has(fn) || (fn === 'run' && explained.has('_hour'));
    assert.ok(isExplained, `${fn} isn’t on the term sheet`);
  }
  for (const [what, then] of levers) assert.ok(what && /[.!]$/.test(then), `${what} | ${then}`);
}

test('every kind of deal has a complete term sheet', () => {
  const dice = rng(5);
  for (const kind of Object.values(KINDS))
    for (let i = 0; i < 60; i++) {
      const deal = { kind: kind.id, ...kind.random(dice) };
      checkSheet(sheet(deal), solidity(deal));
    }
  for (let i = 0; i < 200; i++)
    for (const deal of [randomDeal(dice), randomProject(dice)]) checkSheet(sheet(deal), solidity(deal));
});
test('so does every power agreement', () => {
  const dice = rng(6);
  for (let i = 0; i < 200; i++) {
    const deal = randomAgreement(dice);
    checkSheet(power.sheet(deal), power.solidity(deal).code);
  }
});
test('interest under a dollar is written out in full', () => {
  const loan = { kind: 'loan', ...KINDS.loan.random(rng(1)), amount: '1000000', owes: '1500000', floor: '1500000' };
  const [, , interest] = sheet(loan).terms.find(([name]) => name === 'Paid back');
  assert.equal(interest, '$1.50, so $0.50 in interest');
});
