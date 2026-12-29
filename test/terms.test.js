// The term sheet can't leave things out: every function a person can press has to be a lever, and every lever has to exist in the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { solidity } from '../src/index.js';
import { KINDS } from '../src/kinds.js';
import { FOOT, html, sheet, text } from '../src/terms.js';
import * as power from '../energy/agreement.js';
import { randomAgreement, randomDeal, randomProject, rng } from './random.js';
const dice = seed => {
  const r = rng(seed);
  return {
    ...r,
    cash: () => String(BigInt(r.int(1, 999999)) * 10n ** 4n),
    coins: () => String(BigInt(r.int(1, 99999)) * 10n ** 14n),
    days: hi => ({ n: r.int(1, hi), unit: r.pick(['hour', 'day']) }),
  };
};
function check(s, code) {
  const levers = [...s.keep, ...s.breaks],
    names = new Set(levers.map(l => l[2])),
    t = text(s, FOOT) + html(s);
  assert.doesNotMatch(t, /undefined|NaN|\[object|null/, t);
  for (const f of names) assert.ok(code.includes(`function ${f}(`), `no function ${f}`);
  for (const [, f, rest] of code.matchAll(/ function (\w+)\([^)]*\) (external[^{]*)\{/g))
    if (!/view|pure/.test(rest))
      assert.ok(names.has(f) || (f === 'run' && names.has('_hour')), `${f} isn’t on the term sheet`);
  for (const l of levers) assert.ok(l[0] && l[1] && /[.!]$/.test(l[1]), l.join(' | '));
  assert.doesNotMatch(
    t,
    /\b(?:You|you) (?:pays|gets|puts|takes|keeps|has|is|approves|borrows|lends|closes|says)\b|\.\./,
    t,
  );
}
test('every kind of deal has a complete term sheet', () => {
  const r = dice(5);
  for (const k of Object.values(KINDS))
    for (let i = 0; i < 60; i++) {
      const d = { kind: k.id, ...k.random(r) };
      check(sheet(d), solidity(d));
    }
  for (let i = 0; i < 200; i++) {
    const d = randomDeal(r);
    check(sheet(d), solidity(d));
    const p = randomProject(r);
    check(sheet(p), solidity(p));
  }
});
test('so does every power agreement', () => {
  const r = dice(6);
  for (let i = 0; i < 200; i++) {
    const d = randomAgreement(r);
    check(power.sheet(d), power.solidity(d).code);
  }
});
