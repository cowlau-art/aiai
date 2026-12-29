// Random power agreements: random clauses, random numbers, random behavior. Each deal is written out in English, read back,
// turned into its own contract, compiled, and played beside the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLAUSES, agreement, decisions, needsJudge, parse, restate, solidity } from '../energy/agreement.js';
import { clock } from '../energy/model.js';
import { at, chain, compileAll } from './chain.js';
import { randomAgreement, rng } from './random.js';

const GAMES = Number(process.env.GAMES || 30),
  SEED = Number(process.env.SEED || 5),
  H = 490000,
  RICH = 10n ** 30n;
const tokens = compileAll({ 't.sol': readFileSync(new URL('./contracts/Tokens.sol', import.meta.url), 'utf8') });
const FEED = compileAll({
  'f.sol': `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract F { mapping(uint256 => mapping(uint256 => int256)) v; mapping(uint256 => mapping(uint256 => bool)) k;
  function set(uint256 s, uint256 h, int256 x) external { v[s][h] = x; k[s][h] = true; }
  function read(uint256 s, uint256 h) external view returns (int256) { require(k[s][h], "not final"); return v[s][h]; } }`,
}).F;
const PLAIN =
  'Buy 100 MW of wind for 12 months. The price is fixed at $40. Each side leaves $500,000, and tops up within 3 days if it falls below $250,000.';
const FULL =
  'Buy 100 MW of wind for 12 months. The price stays between $30 and $50. Nobody pays when the market price is below $0. The farm never pays more than $100 per MWh. Only the first 250 MWh each hour count. The farm promises 60,000 MWh a month, or pays $20 for each MWh short, up to $500,000 in total. Storms don’t count if the judge agrees. Either side can dispute a bill for 10 days, and the judge decides. If a price is missing for 5 days, that hour doesn’t count. Either side can leave with 30 days’ notice and a $200,000 fee. Each side leaves $500,000, and tops up within 3 days if it falls below $250,000.';

test('2,000 random agreements survive being written out and read back', () => {
  const r = rng(SEED),
    key = d => JSON.stringify(CLAUSES.map(c => d[c.id] ?? null));
  for (let i = 0; i < 2000; i++) {
    const d = randomAgreement(r),
      p = parse(restate(d));
    assert.ok(p.ok, restate(d) + JSON.stringify(p.issues));
    assert.equal(key(p.deal), key(d));
  }
});
test('anything it doesn’t recognize stops the deal', () => {
  for (const extra of [
    'The farm is nice.',
    'Never pay the farm.',
    'The price is fixed at $50.',
    'Nobody pays when the market price is below $0 unless I say so.',
    'Buy 10 MW of coal for 2 months.',
  ])
    assert.equal(parse(PLAIN + ' ' + extra).ok, false, extra);
  for (const [a, b] of [
    ['12 months', '13 months'],
    ['100 MW', '0 MW'],
    ['$250,000', '$600,000'],
    ['3 days', '0 days'],
  ])
    assert.equal(parse(PLAIN.replace(a, b)).ok, false, b);
  assert.deepEqual(
    parse('Buy 100 MW of wind for 12 months.').issues.map(i => i.level),
    ['question', 'question'],
  );
  assert.equal(parse(PLAIN.replace('between', '')).ok, true);
  assert.equal(parse(FULL.replace(/’/g, "'")).ok, true);
});
test('each clause adds code, and every subset compiles without warnings', () => {
  const full = parse(FULL).deal,
    r = rng(3),
    opt = ['stop', 'cap', 'most', 'promise', 'storm', 'dispute', 'missing', 'exit'],
    base = decisions(solidity(parse(PLAIN).deal).code);
  for (const id of opt) {
    const d = parse(PLAIN).deal;
    d[id] = full[id];
    const s = solidity(d);
    compileAll({ 'a.sol': s.code });
    assert.ok(decisions(s.code) > base, id);
    assert.ok(s.lines.some(l => l.clause === id));
  }
  for (let i = 0; i < 12; i++) {
    const d = { ...full };
    for (const id of opt) if (r.f() < 0.5) delete d[id];
    compileAll({ 'a.sol': solidity(d).code });
  }
  const c = solidity(full).code,
    size = compileAll({ 'a.sol': c }).PowerAgreement.size;
  console.log(
    `# simple: ${solidity(parse(PLAIN).deal).code.split('\n').length} lines, ${base} decisions. All clauses: ${c.split('\n').length} lines, ${decisions(c)} decisions, ${size} bytes`,
  );
  assert.ok(size < 24576);
});

export async function world(d, billHours, start = H + 2) {
  const c = await chain(H),
    clk = clock(H),
    who = [at(100), at(101)],
    J = at(102),
    tok = await c.deploy(at(99), tokens.Token),
    fk = await c.deploy(at(99), FEED),
    R = new Map();
  const fd = {
      read: (s, h) => (R.has(s + ':' + h) ? { ok: true, value: R.get(s + ':' + h) } : { ok: false, why: 'not final' }),
    },
    k = await c.deploy(at(99), compileAll({ 'a.sol': solidity(d, { billHours }).code }).PowerAgreement, [
      tok.address,
      fk.address,
      ...who,
      ...(needsJudge(d) ? [J] : []),
      start,
    ]),
    m = agreement(clk, fd, d, start, { billHours });
  for (const p of who) {
    await c.call(p, tok, 'mint', [p, RICH]);
    await c.call(p, tok, 'approve', [k.address, RICH]);
  }
  return {
    c,
    clk,
    k,
    m,
    tok,
    who,
    J,
    log: [restate(d)],
    go(s) {
      c.now += s;
      clk.t += s;
    },
    async set(s, h, v) {
      R.set(s + ':' + h, v);
      await c.call(at(9), fk, 'set', [s, h, v]);
    },
    async same(name, mine, theirs) {
      this.log.push(`${name}: ${mine.ok ? 'ok' : mine.why}`);
      assert.equal(theirs.ok, mine.ok, `${this.log.join('\n')}\nEVM: ${theirs.why || 'ok'}`);
      if (!mine.ok) assert.equal(theirs.why, mine.why, this.log.join('\n'));
      return mine;
    },
    async check() {
      const S = this.m.state,
        v = (f, a) => c.view(k, f, a),
        eq = async (f, x, a) => assert.equal(await v(f, a), x, f + '\n' + this.log.join('\n'));
      await eq('status', BigInt(['Waiting', 'Live', 'Over'].indexOf(S.status)));
      await eq('nextHour', BigInt(S.nextHour));
      await eq('endHour', BigInt(S.endHour));
      await eq('running', S.running);
      await eq('paidBills', BigInt(S.paidBills));
      await eq('unpaid', S.unpaid);
      for (const i of [0, 1]) {
        await eq('held', S.held[i], [i]);
        await eq('calledAt', BigInt(S.calledAt[i]), [i]);
      }
      if (S.bills.length) await eq('bills', S.bills.at(-1).toBuyer, [S.bills.length - 1]);
      assert.equal(S.held[0] + S.held[1], S.cash);
      assert.equal(await c.view(tok, 'balanceOf', [k.address]), S.cash);
    },
  };
}
test(`${GAMES} random agreements: the contract and the model agree on every move, and no money appears or disappears`, async () => {
  const r = rng(SEED),
    seen = {};
  let ended = 0;
  for (let g = 0; g < GAMES; g++) {
    const d = randomAgreement(r),
      B = r.pick([4, 9, 24]),
      w = await world(d, B),
      { c, k, m } = w,
      S = m.state,
      act = async (fn, who, args, mine) => {
        const x = await w.same(
          `${fn} ${who} ${args}`,
          mine(),
          await c.call(who === 'judge' ? w.J : w.who[who] || at(77), k, fn, args),
        );
        seen[fn + (x.ok ? '' : ': ' + x.why)] = 1;
        return x;
      };
    const each = async (fn, who, ...a) => act(fn, who, a, () => m[fn](who, ...a)),
      money = () => BigInt(r.int(0, 900000)) * 10000n;
    for (const i of r.pick([
      [0, 1],
      [1, 0],
      [0, 1, 1],
      [2, 0, 1],
      [0, 0, 1],
    ]))
      await each('join', i);
    w.go(2 * 3600);
    for (let i = 0; i < 90; i++) {
      if (S.status === 'Live' && (S.calledAt[0] || S.calledAt[1]) && r.f() < 0.3) {
        w.go(r.pick([3600, d.margin.days * 86400]));
        await each('endForNoTopUp', S.calledAt[0] ? 1 : 0);
        await w.check();
        continue;
      }
      const x = r.f();
      if (x < 0.22) {
        const h = w.clk.hour;
        w.go(3600 * r.pick([1, 1, 1, 24]));
        for (let q = h; q < Math.min(w.clk.hour, H + 100); q++) {
          if (r.f() < 0.93) await w.set(1, q, BigInt(r.int(-60, 250)) * 1000000n + BigInt(r.int(0, 999)));
          if (r.f() < 0.97) await w.set(2, q, BigInt(r.int(-1, 60000)));
        }
      } else if (x < 0.55) await act('run', 2, [1], () => m.hour());
      else if (x < 0.7) await act('pay', 2, [], () => m.pay());
      else if (x < 0.74) await each('topUp', r.int(0, 2), money());
      else if (x < 0.83) await each('endForNoTopUp', S.calledAt[0] ? 1 : S.calledAt[1] ? 0 : r.int(0, 2));
      else if (x < 0.87) await each('withdraw', r.int(0, 2));
      else if (x < 0.92 && d.dispute) {
        await each('dispute', r.int(0, 2));
        if (r.f() < 0.7) await each('rule', r.pick(['judge', 'judge', 0]), r.int(0, 4), money() - money());
      } else if (x < 0.97 && d.storm) {
        const a = S.nextHour + r.int(-1, 2);
        await each('claimStorm', r.pick([1, 1, 0]), a, a + r.int(0, 6));
        if (r.f() < 0.8) await each('answerStorm', r.pick(['judge', 'judge', 1]), r.f() < 0.6);
      } else if (d.exit) await each('leave', r.int(0, 2));
      await w.check();
    }
    if (S.status === 'Over') {
      ended++;
      w.go(9 * 86400);
      for (let i = 0; i < S.bills.length; i++) if (S.bills[i].disputed) await each('rule', 'judge', i, 5n);
      while (S.paidBills < S.bills.length) await act('pay', 2, [], () => m.pay());
      for (const i of [0, 1]) await each('withdraw', i);
      await w.check();
      assert.equal(S.cash, 0n);
    }
  }
  for (const must of ['endForNoTopUp', 'endForNoTopUp: too early', 'leave', 'rule', 'answerStorm', 'withdraw'])
    if (GAMES >= 30 && !process.env.SEED) assert.ok(seen[must], 'never reached: ' + must);
  console.log(`# ${ended} of ${GAMES} ran to the end. Seen: ${Object.keys(seen).sort().join(', ')}`);
});
test('a whole month runs in one block', async () => {
  const w = await world(parse(FULL).deal, 720);
  for (const p of w.who) await w.c.call(p, w.k, 'join');
  w.go(800 * 3600);
  for (let h = H + 2; h < H + 722; h++) {
    await w.set(1, h, 45000000n);
    await w.set(2, h, 90000n);
  }
  const r = await w.c.call(at(9), w.k, 'run', [720]);
  assert.ok(r.ok, r.why);
  console.log(`# gas for 720 hours: ${w.c.gas}`);
  assert.ok(w.c.gas < 30_000_000n);
});

test('edges: exact boundaries for topping up, disputing, damages and leaving', async () => {
  const d = parse(
      'Buy 1 MW of wind for 4 months. The price is fixed at $40. The farm promises 10 MWh a month, or pays $20 for each MWh short, up to $30 in total. Either side can dispute a bill for 1 day, and the judge decides. Either side can leave with 1 day’s notice and a $5 fee. Each side leaves $100, and tops up within 1 day if it falls below $60.',
    ).deal,
    D = 1000000n;
  const w = await world(d, 40),
    { c, k, m } = w,
    both = async (fn, who, ...a) => w.same(fn, m[fn](who, ...a), await c.call(w.who[who] || w.J, k, fn, a)),
    run = async n => {
      for (let i = 0; i < n; i++) await w.same('run', m.hour(), await c.call(at(9), k, 'run', [1]));
    },
    pay = async () => w.same('pay', m.pay(), await c.call(at(9), k, 'pay'));
  await both('join', 0);
  await both('join', 1);
  for (let h = H + 2; h < H + 82; h++) {
    await w.set(1, h, 20n * D);
    await w.set(2, h, h < H + 42 ? 50n : 0n);
  }
  w.go(42 * 3600);
  await run(40);
  assert.equal(m.state.bills[0].toBuyer, -40n * D + 30n * D); // 2 MWh at $20 below, then 8 MWh short is $160, held to $30
  w.go(86399);
  assert.equal((await pay()).why, 'can still be disputed');
  w.go(1);
  await both('dispute', 0);
  assert.equal(m.state.bills[0].disputed, false);
  assert.ok((await pay()).ok);
  assert.deepEqual(m.state.held, [90n * D, 110n * D]);
  await w.check();
  await both('withdraw', 1);
  await both('withdraw', 0);
  w.go(40 * 3600);
  await run(40);
  assert.equal(m.state.bills[1].toBuyer, 0n);
  await w.check(); // the $30 is used up
  await both('leave', 1);
  assert.equal(m.state.endHour, w.clk.hour + 24);
  await w.check();
});
test('edges: exactly the minimum is enough, and one second early is too early', async () => {
  const d = parse(
      'Buy 1 MW of wind for 1 month. The price is fixed at $40. Each side leaves $100, and tops up within 1 day if it falls below $60.',
    ).deal,
    D = 1000000n;
  for (const [mwh, called] of [
    [2n, false],
    [3n, true],
  ]) {
    const w = await world({ ...d, size: { ...d.size, months: 2 } }, 1),
      { c, k, m } = w;
    for (const i of [0, 1]) {
      m.join(i);
      await c.call(w.who[i], k, 'join');
    }
    await w.set(1, H + 2, 20n * D);
    await w.set(2, H + 2, mwh * 1000n);
    w.go(3 * 3600);
    m.hour();
    await c.call(at(9), k, 'run', [1]);
    m.pay();
    await c.call(at(9), k, 'pay');
    await w.check();
    assert.equal(!!m.state.calledAt[0], called);
    if (called) {
      w.go(86399);
      await w.same('early', m.endForNoTopUp(1), await c.call(w.who[1], k, 'endForNoTopUp'));
      w.go(1);
      assert.ok((await w.same('on time', m.endForNoTopUp(1), await c.call(w.who[1], k, 'endForNoTopUp'))).ok);
      await w.check();
      assert.equal(m.state.held[0], 0n);
    }
  }
});
test('edges: a price exactly at the limit still counts, and one millionth below doesn’t', async () => {
  const d = parse(
      'Buy 1 MW of wind for 1 month. The price is fixed at $40. Nobody pays when the market price is below $20. Each side leaves $100, and tops up within 1 day if it falls below $1.',
    ).deal,
    w = await world(d, 3);
  for (const i of [0, 1]) {
    w.m.join(i);
    await w.c.call(w.who[i], w.k, 'join');
  }
  w.go(4 * 3600);
  for (const [i, p, owed] of [
    [0, 20000000n, -20000000n],
    [1, 19999999n, -20000000n],
  ]) {
    await w.set(1, H + 2 + i, p);
    await w.set(2, H + 2 + i, 1000n);
    w.m.hour();
    await w.c.call(at(9), w.k, 'run', [1]);
    assert.equal(w.m.state.running, owed);
    await w.check();
  }
});
test('edges: storms, missing prices, exit fees and second disputes', async () => {
  const say = extra =>
      parse(
        `Buy 1 MW of wind for 4 months. The price is fixed at $40. ${extra} Each side leaves $100, and tops up within 1 day if it falls below $1.`,
      ).deal,
    D = 1000000n,
    day = 86400;
  const open = async (extra, B) => {
    const w = await world(say(extra), B),
      { c, k, m } = w;
    w.both = async (fn, who, ...a) =>
      w.same(fn, m[fn](who, ...a), await c.call(who === 'judge' ? w.J : w.who[who], k, fn, a));
    w.run = async () => w.same('run', m.hour(), await c.call(at(9), k, 'run', [1]));
    await w.both('join', 0);
    await w.both('join', 1);
    return w;
  };
  {
    const w = await open('Storms don’t count if the judge agrees.', 24);
    await w.set(1, H + 2, 20n * D);
    await w.set(2, H + 2, 1000n);
    w.go(2 * 3600);
    await w.both('claimStorm', 1, H + 2, H + 4); // the judge never answers
    w.go(10 * day - 1);
    assert.equal((await w.run()).why, 'waiting for the judge');
    w.go(1);
    assert.ok((await w.run()).ok);
    assert.equal(w.m.state.running, -20n * D);
    await w.check();
  }
  {
    const w = await open('If a price is missing for 1 day, that hour doesn’t count.', 24);
    w.go(3 * 3600 + day - 1);
    assert.equal((await w.run()).why, 'waiting for data');
    w.go(1);
    assert.ok((await w.run()).ok);
    await w.check();
  }
  for (const [who, owed] of [
    [0, 5n * D],
    [1, -5n * D],
  ]) {
    const w = await open('Either side can leave with 1 day’s notice and a $5 fee.', 40);
    for (let h = H + 2; h < H + 30; h++) {
      await w.set(1, h, 40n * D);
      await w.set(2, h, 0n);
    }
    w.go(2 * 3600);
    await w.both('leave', who);
    w.go(26 * 3600);
    for (let i = 0; i < 24; i++) await w.run();
    assert.equal(w.m.state.status, 'Over');
    assert.equal(w.m.state.bills[0].toBuyer < 0n, who === 0);
    assert.equal(w.m.state.bills[0].toBuyer, -owed);
    await w.check();
  }
  {
    const w = await open('Either side can dispute a bill for 1 day, and the judge decides.', 4);
    for (let h = H + 2; h < H + 6; h++) {
      await w.set(1, h, 20n * D);
      await w.set(2, h, 1000n);
    }
    w.go(6 * 3600);
    for (let i = 0; i < 4; i++) await w.run();
    await w.both('dispute', 0);
    await w.both('rule', 'judge', 0, 3n * D);
    assert.equal((await w.both('dispute', 1)).why, 'already disputed');
    assert.ok((await w.same('pay', w.m.pay(), await w.c.call(at(9), w.k, 'pay'))).ok);
    await w.check();
  }
});
