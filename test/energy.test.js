// The energy contracts, run on a real Ethereum virtual machine beside the JavaScript in energy/model.js.
// Random people do random things. Both must agree on every success, every refusal and its reason, and every balance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auction, certificates, clock, feed, findPrice, flex, sums, swap } from '../energy/model.js';
import { at, chain, compileAll, energySources } from './chain.js';
import { rng } from './random.js';

const art = compileAll(energySources()),
  tokens = compileAll({ 't.sol': readFileSync(new URL('./contracts/Tokens.sol', import.meta.url), 'utf8') });
const GAMES = Number(process.env.GAMES || 40),
  SEED = Number(process.env.SEED || 7),
  H = 490000,
  RICH = 10n ** 30n,
  D = 1_000_000n;
const REP = [at(1), at(2), at(3)];

async function world(people, hour = H, token = 'Token') {
  const c = await chain(hour),
    clk = clock(hour),
    tok = await c.deploy(at(99), tokens[token]),
    fk = await c.deploy(at(99), art.Feed, [REP]),
    fd = feed(clk);
  const log = [],
    w = {
      c,
      clk,
      tok,
      fk,
      fd,
      log,
      wait(s) {
        c.now += s;
        clk.t += s;
      },
      async open(k) {
        for (const p of people) {
          await c.call(p, tok, 'mint', [p, RICH]);
          await c.call(p, tok, 'approve', [k.address, RICH]);
        }
      },
      async same(name, mine, theirs) {
        log.push(`${name} -> ${mine.ok ? 'ok' : mine.why}`);
        assert.equal(theirs.ok, mine.ok, `${log.join('\n')}\nEVM said: ${theirs.why || 'ok'}`);
        if (!mine.ok) assert.equal(theirs.why, mine.why, log.join('\n'));
        return mine;
      },
      async report(i, s, h, v) {
        return w.same(
          `report ${i} ${BigInt(s) % 10000n} ${h} ${v}`,
          fd.report(i, s, h, v),
          await c.call(REP[i] || at(77), fk, 'report', [s, h, v]),
        );
      },
      async all(s, h, v) {
        for (const i of [0, 1]) await w.report(i, s, h, v);
      },
      async cash(k, x) {
        assert.equal(await c.view(tok, 'balanceOf', [k.address]), x, log.join('\n'));
      },
    };
  return w;
}
const run = (name, n, f) =>
  test(`${n} random ${name}`, async () => {
    const r = rng(SEED);
    for (let i = 0; i < n; i++) await f(r);
  });

run('sets of reports: the feed matches the model', GAMES, async r => {
  const w = await world([]);
  for (let i = 0; i < 14; i++) {
    const s = r.int(1, 2),
      h = H - r.int(-1, 2);
    if (r.f() < 0.7) await w.report(r.int(0, 3), s, h, BigInt(r.pick([5, 5, 5, -40, 900, r.int(-99, 99)])));
    const mine = w.fd.read(s, h),
      theirs = await w.c.call(at(9), w.fk, 'read', [s, h]);
    await w.same('read', mine, theirs);
    if (mine.ok) assert.equal(w.fk.iface.decodeFunctionResult('read', theirs.ret)[0], mine.value);
  }
});

test('one liar can’t move the feed, in any order, and a final reading never changes', () => {
  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  for (const o of orders)
    for (let liar = 0; liar < 3; liar++)
      for (const lie of [-(10n ** 30n), 0n, 10n ** 30n]) {
        const f = feed(clock(H));
        let first = null;
        for (const i of o) {
          f.report(i, 1, H - 1, i === liar ? lie : 45n);
          const x = f.read(1, H - 1);
          if (x.ok) {
            first ??= x.value;
            assert.equal(x.value, first);
          }
        }
        assert.equal(first, 45n);
      }
});

run('auctions: contract and model agree, nothing is stranded', GAMES, async r => {
  const n = r.int(2, 14),
    who = Array.from({ length: n }, (_, i) => at(100 + i)),
    w = await world(who),
    hour = H + 1,
    bond = BigInt(r.pick([0, 20, 137])) * D;
  const k = await w.c.deploy(at(99), art.PowerAuction, [w.tok.address, w.fk.address, hour, bond]),
    m = auction(w.clk, w.fd, hour, bond);
  await w.open(k);
  for (const p of [...who, who[0]]) {
    const a = [r.f() < 0.5, BigInt(r.int(0, 9)) * r.pick([1n, 10n]) * D + BigInt(r.int(0, 1)), BigInt(r.int(0, 60))];
    await w.same('order ' + a, m.order(p, ...a), await w.c.call(p, k, 'order', a));
  }
  await w.same('early', m.clear(0n), await w.c.call(at(9), k, 'clear', [0n]));
  w.wait(3600);
  await w.same('late', m.order(at(9), true, 1n, 1n), await w.c.call(at(9), k, 'order', [true, 1n, 1n]));
  const p = findPrice(m.state.orders);
  for (const q of [p + 1n, p - 1n, p + 7n * D, p, p])
    if (q >= 0n) await w.same('clear ' + q, m.clear(q), await w.c.call(at(9), k, 'clear', [q]));
  assert.ok(m.state.cleared && m.state.price === p);
  const [b, s] = [true, false].map(side =>
    m.state.orders.filter(o => o.buy === side).reduce((a, o) => a + o.filled, 0n),
  );
  assert.equal(b, m.state.volume);
  assert.equal(s, m.state.volume);
  for (const o of m.state.orders)
    if (o.filled > 0n) assert.ok(o.buy ? o.limit >= p : o.limit <= p, 'nobody trades past their limit');
  await w.same('no meter yet', m.settle(), await w.c.call(at(9), k, 'settle'));
  w.wait(3600);
  if (!m.state.settled) {
    for (const o of m.state.orders)
      if (!o.buy)
        await w.all(
          o.who,
          hour,
          (o.mwh * 1000n * BigInt(r.pick([0, 50, 100, 100, 100, 120, -5]))) / 100n + BigInt(r.int(0, 3)),
        );
    await w.same('settle', m.settle(), await w.c.call(at(9), k, 'settle'));
  }
  for (const q of who) {
    const mine = m.withdraw(q),
      before = await w.c.view(w.tok, 'balanceOf', [q]);
    await w.same('withdraw', mine, await w.c.call(q, k, 'withdraw'));
    if (mine.ok) assert.equal((await w.c.view(w.tok, 'balanceOf', [q])) - before, mine.amount);
  }
  assert.equal(m.state.cash, 0n);
  await w.cash(k, 0n);
});

test('only one price ever passes, and it trades the most power possible', () => {
  const r = rng(SEED + 1);
  for (let g = 0; g < 400; g++) {
    const orders = Array.from({ length: r.int(1, 12) }, (_, i) => ({
      who: i,
      buy: r.f() < 0.5,
      limit: BigInt(r.int(0, 12)),
      mwh: BigInt(r.int(1, 9)),
    }));
    const vol = p => {
        const s = sums(orders, p);
        return s.demand < s.supply ? s.demand : s.supply;
      },
      all = Array.from({ length: 15 }, (_, p) => BigInt(p));
    const pass = all.filter(p => {
      const s = sums(orders, p);
      return s.above <= s.supply && (s.demand > s.below || p === 0n);
    });
    assert.deepEqual(pass, [findPrice(orders)]);
    assert.equal(
      vol(pass[0]),
      all.map(vol).reduce((a, b) => (a > b ? a : b)),
    );
  }
});

run('swaps: contract and model agree, no money appears or disappears', GAMES, async r => {
  const who = [at(100), at(101)],
    w = await world([...who, at(77)]),
    n = r.int(1, 30),
    margin = BigInt(r.int(50, 4000)) * D;
  const t = {
    strike: BigInt(r.int(-20, 90)) * D,
    firstHour: H + 2,
    hourCount: n,
    margin,
    minimum: (margin * BigInt(r.int(10, 100))) / 100n,
    cure: r.pick([0, 3600, 7200]),
    skipNegative: r.f() < 0.5,
    priceSeries: 1,
    meterSeries: 2,
  };
  const k = await w.c.deploy(at(99), art.PowerSwap, [
      w.tok.address,
      [...who, w.fk.address, 1, 2, t.strike, t.firstHour, n, margin, t.minimum, t.cure, t.skipNegative],
    ]),
    m = swap(w.clk, w.fd, t);
  await w.open(k);
  const all = [...who, at(77)],
    go = async (fn, i, ...a) =>
      w.same(
        `${fn} ${i} ${a}`,
        i === null ? m[fn](...a) : m[fn](i, ...a),
        await w.c.call(i === null ? at(9) : all[i], k, fn, a),
      );
  await go('withdraw', 0);
  await go('settle', null);
  for (const i of r.pick([[0, 1], [1, 0], [1, 1, 0], [2, 0, 1], [0]])) await go('join', i);
  w.wait(2 * 3600);
  for (let i = 0; i < 60; i++) {
    const x = r.f();
    if (x < 0.3) {
      const h = w.clk.hour;
      w.wait(3600);
      if (h < t.firstHour + n) {
        await w.all(1, h, BigInt(r.int(-60, 250)) * D + BigInt(r.int(0, 999)));
        if (r.f() < 0.95) await w.all(2, h, BigInt(r.int(-1, 30000)));
      }
    } else if (x < 0.7) await go('settle', null);
    else if (x < 0.8) await go('topUp', r.int(0, 2), BigInt(r.int(0, 2000)) * D);
    else if (x < 0.9) await go('terminate', r.int(0, 2));
    else await go('withdraw', r.int(0, 2));
    const S = m.state;
    assert.equal(S.held[0] + S.held[1], S.cash);
    await w.cash(k, S.cash);
    for (const i of [0, 1]) {
      assert.equal(await w.c.view(k, 'held', [i]), S.held[i], w.log.join('\n'));
      assert.equal(await w.c.view(k, 'calledAt', [i]), BigInt(S.calledAt[i]));
    }
    assert.equal(await w.c.view(k, 'status'), BigInt(['Waiting', 'Live', 'Done', 'Defaulted'].indexOf(S.status)));
    assert.equal(await w.c.view(k, 'shortfall'), S.shortfall);
  }
});

run('certificate histories: contract and model agree, nothing is counted twice', GAMES, async r => {
  const who = [at(100), at(101), at(102)],
    w = await world([]),
    k = await w.c.deploy(at(99), art.HourlyCertificates, [w.fk.address, at(50)]),
    m = certificates(w.fd);
  const go = async (fn, from, name, ...a) =>
    w.same(`${fn} ${a}`, fn === 'issue' ? m[fn](...a) : m[fn](name, ...a), await w.c.call(from, k, fn, a));
  for (const a of [
    [who[0], 11],
    [who[1], 12],
    [who[1], 11],
  ])
    await go('addPlant', at(50), 'registrar', ...a);
  await go('addPlant', who[0], who[0], who[0], 13);
  for (const a of [
    [who[1], 21],
    [who[2], 22],
    [who[2], 23],
    [who[2], 21],
  ])
    await go('addUser', at(50), 'registrar', ...a);
  const made = {},
    hs = [H - 1, H - 2, H - 3];
  for (const h of hs)
    for (const s of [11, 12, 21, 22]) {
      const v = BigInt(r.int(-1, 60));
      if (r.f() < 0.9) {
        await w.all(s, h, v);
        if (s < 20) made[h] = (made[h] || 0n) + (v > 0n ? v : 0n);
      }
    }
  for (let i = 0; i < 40; i++) {
    const h = r.pick(hs),
      a = r.pick(who),
      x = BigInt(r.int(0, 30));
    if (r.f() < 0.35) await go('issue', at(9), null, r.int(0, 2), h);
    else if (r.f() < 0.4) await go('send', a, a, r.pick(who), h, x);
    else await go('use', a, a, h, x);
  }
  for (const h of hs) {
    let sum = 0n;
    for (const a of who) {
      sum += m.balance(h, a) + m.matched(a, h);
      assert.equal(await w.c.view(k, 'balance', [h, a]), m.balance(h, a));
      assert.equal(await w.c.view(k, 'matched', [a, h]), m.matched(a, h));
    }
    assert.ok(sum <= (made[h] || 0n));
  }
  const s = m.score(who[1], H - 3, 3),
    q = await w.c.call(at(9), k, 'score', [who[1], H - 3, 3]);
  await w.same('score', s, q);
  if (s.ok) assert.equal(k.iface.decodeFunctionResult('score', q.ret)[0], s.value);
});

run('flexibility agreements: contract and model agree, deposits always cover what’s owed', GAMES, async r => {
  const who = [at(100), at(101)],
    w = await world([...who, at(77)]),
    t = {
      kw: BigInt(r.int(1, 20000)),
      rate: BigInt(r.int(0, 900)) * D + 1n,
      penalty: BigInt(r.int(0, 900)) * D,
      maxHours: r.int(1, 5),
      notice: r.pick([0, 3600]),
      lastHour: H + 90,
      meterSeries: 5,
    };
  const k = await w.c.deploy(at(99), art.FlexContract, [
      w.tok.address,
      [...who, w.fk.address, 5, t.kw, t.rate, t.penalty, t.maxHours, t.notice, t.lastHour],
    ]),
    m = flex(w.clk, w.fd, t);
  await w.open(k);
  const all = [...who, at(77)],
    go = async (fn, i, ...a) =>
      w.same(
        `${fn} ${i} ${a}`,
        i === null ? m[fn](...a) : m[fn](i, ...a),
        await w.c.call(i === null ? at(9) : all[i], k, fn, a),
      );
  const base = r.int(10, 30000),
    back = r.pick([12, 12, 12, 8]);
  for (let d = 1; d <= back; d++)
    for (const x of [2, 3, 4]) await w.all(5, H + x - d * 24, BigInt(base + r.int(-9, 9)));
  await go('call', 0, H + 3);
  for (const i of [2, 0, 1, 1]) await go('join', i);
  for (let d = 0; d < 4; d++) {
    for (let j = 0; j < 3; j++) await go('call', r.pick([0, 0, 0, 1]), H + d * 24 + r.int(1, 4));
    for (let h = 0; h < 24; h++) {
      const x = w.clk.hour;
      w.wait(3600);
      if ([2, 3, 4].includes((x - H) % 24))
        await w.all(5, x, BigInt(Math.max(0, base - r.pick([0, 0, 1000, 9000, 30000]))));
    }
    for (const x of [1, 2, 3, 4]) if (r.f() < 0.8) await go('settle', null, H + d * 24 + x);
    if (r.f() < 0.4) await go('withdraw', r.int(0, 2));
    if (r.f() < 0.3) await go('finish', null);
  }
  for (const h of [...m.state.called]) if (!m.state.settled.has(h)) await go('settle', null, h);
  await go('finish', null);
  for (const i of [0, 1]) await go('withdraw', i);
  const S = m.state;
  assert.equal(S.cash, S.budget + S.deposit + S.credit[0] + S.credit[1]);
  assert.ok(S.budget >= 0n && S.deposit >= 0n);
  await w.cash(k, S.cash);
});

test('a full auction clears and settles inside one block', async () => {
  const who = Array.from({ length: 64 }, (_, i) => at(100 + i)),
    w = await world(who),
    k = await w.c.deploy(at(99), art.PowerAuction, [w.tok.address, w.fk.address, H + 1, 20n * D]);
  await w.open(k);
  const orders = [];
  for (const [i, p] of who.entries()) {
    const a = [i % 2 === 0, BigInt(20 + i) * D, 10n];
    orders.push({ who: p, buy: a[0], limit: a[1], mwh: a[2] });
    assert.ok((await w.c.call(p, k, 'order', a)).ok);
  }
  assert.equal((await w.c.call(at(9), k, 'order', [true, 1n, 1n])).why, 'full');
  w.wait(7200);
  assert.ok((await w.c.call(at(9), k, 'clear', [findPrice(orders)])).ok);
  const clear = w.c.gas;
  for (const p of who) await w.all(p, H + 1, 10000n);
  assert.ok((await w.c.call(at(9), k, 'settle')).ok);
  console.log(`# gas for 64 orders: clear ${clear}, settle ${w.c.gas}`);
  assert.ok(clear < 10_000_000n && w.c.gas < 10_000_000n);
});

// Each of these pins an edge that random play rarely lands on. They were added after planting bugs and seeing which ones got through.
test('edges: the middle of three different reports, whichever arrives where', async () => {
  const w = await world([]);
  let h = H - 1;
  for (const v of [
    [1, 2, 3],
    [1, 3, 2],
    [2, 1, 3],
    [2, 3, 1],
    [3, 1, 2],
    [3, 2, 1],
    [-5, -9, 0],
  ]) {
    for (const i of [0, 1, 2]) await w.report(i, 9, h, BigInt(v[i]));
    assert.equal(await w.c.view(w.fk, 'read', [9, h]), BigInt([...v].sort((a, b) => a - b)[1]));
    h--;
  }
  for (const pair of [
    [0, 1],
    [1, 2],
    [0, 2],
  ]) {
    for (const i of pair) await w.report(i, 9, h, -7n);
    assert.equal(await w.c.view(w.fk, 'read', [9, h]), -7n);
    h--;
  }
});
test('edges: nobody can withdraw twice', async () => {
  const b = at(100),
    s = at(101),
    w = await world([b, s]),
    k = await w.c.deploy(at(99), art.PowerAuction, [w.tok.address, w.fk.address, H + 1, 10n * D]);
  await w.open(k);
  await w.c.call(b, k, 'order', [true, 50n * D, 5n]);
  await w.c.call(s, k, 'order', [false, 30n * D, 5n]);
  w.wait(3600);
  assert.ok((await w.c.call(b, k, 'clear', [50n * D])).ok === false);
  assert.ok((await w.c.call(b, k, 'clear', [30n * D])).ok);
  assert.ok((await w.c.call(b, k, 'withdraw')).ok);
  assert.equal((await w.c.call(b, k, 'withdraw')).why, 'nothing due');
  await w.cash(k, 200n * D);
});
test('edges: margin calls start below the minimum, not at it, and end on the exact second', async () => {
  const who = [at(100), at(101)],
    w = await world(who),
    k = await w.c.deploy(at(99), art.PowerSwap, [
      w.tok.address,
      [...who, w.fk.address, 1, 2, 50n * D, H + 1, 9, 100n * D, 60n * D, 7200, false],
    ]);
  await w.open(k);
  for (const p of who) assert.ok((await w.c.call(p, k, 'join')).ok);
  w.wait(3600);
  const hour = async p => {
    const h = w.clk.hour;
    w.wait(3600);
    await w.all(1, h, p * D);
    await w.all(2, h, 1000n);
    assert.ok((await w.c.call(at(9), k, 'settle')).ok);
  };
  await hour(10n);
  assert.equal(await w.c.view(k, 'held', [0]), 60n * D);
  assert.equal(await w.c.view(k, 'calledAt', [0]), 0n);
  await hour(49n);
  assert.notEqual(await w.c.view(k, 'calledAt', [0]), 0n);
  w.wait(7199);
  assert.equal((await w.c.call(who[1], k, 'terminate')).why, 'too early');
  w.wait(1);
  assert.ok((await w.c.call(who[1], k, 'terminate')).ok);
  assert.equal(await w.c.view(k, 'held', [0]), 0n);
});
test('edges: certificates can cover exactly what was used, and no more', async () => {
  const w = await world([]),
    k = await w.c.deploy(at(99), art.HourlyCertificates, [w.fk.address, at(50)]),
    u = at(100);
  await w.c.call(at(50), k, 'addPlant', [u, 1]);
  await w.c.call(at(50), k, 'addUser', [u, 2]);
  await w.all(1, H - 1, 80n);
  await w.all(2, H - 1, 50n);
  await w.c.call(u, k, 'issue', [0, H - 1]);
  assert.equal((await w.c.call(u, k, 'use', [H - 1, 51n])).why, 'more than you used');
  assert.ok((await w.c.call(u, k, 'use', [H - 1, 50n])).ok);
  assert.equal(await w.c.view(k, 'score', [u, H - 1, 1]), 10000n);
  assert.equal((await w.c.call(u, k, 'use', [H - 2, 1n])).why, 'not enough');
});
test('edges: the grid has to give full notice', async () => {
  const who = [at(100), at(101)],
    w = await world(who),
    k = await w.c.deploy(at(99), art.FlexContract, [
      w.tok.address,
      [...who, w.fk.address, 5, 10n, D, D, 3, 7200, H + 90],
    ]);
  await w.open(k);
  for (const p of who) await w.c.call(p, k, 'join');
  assert.equal((await w.c.call(who[0], k, 'call', [H + 1])).why, 'not enough notice');
  assert.ok((await w.c.call(who[0], k, 'call', [H + 2])).ok);
  w.wait(1);
  assert.equal((await w.c.call(who[0], k, 'call', [H + 2])).why, 'not enough notice');
});
