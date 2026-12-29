// Deals with votes, late penalties, holdbacks and judges. Random ones are written out, read back, compiled and played beside the simulator.
import test from 'node:test';
import { AbiCoder } from 'ethers';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, parse, restate, seconds, simulate, solidity } from '../src/index.js';
import { at, chain, compileAll } from './chain.js';
import { randomDeal, randomProject, rng } from './random.js';
import { strangers, swapped } from '../src/guard.js';
import { trace } from '../src/trace.js';

const GAMES = Number(process.env.GAMES || 40),
  SEED = Number(process.env.SEED || 3),
  RICH = 10n ** 30n;
const tokens = compileAll({ 't.sol': readFileSync(new URL('./contracts/Tokens.sol', import.meta.url), 'utf8') });
const BIG =
  'Ben pays Ana $20,000 when the foundation passes inspection, then $30,000 when the roof is on. Refund Ben after 180 days. 2 of Cara, Dev and Elena approve. Each payment loses 5% for every week after 60 days, up to 20%. Hold back 10% of each payment for 30 days. Kim settles arguments.';

const sorted = o =>
  JSON.stringify(o, (k, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
  );
test('2,000 random projects survive being written out and read back', () => {
  const r = rng(SEED);
  for (let i = 0; i < 2000; i++) {
    const d = randomProject(r),
      p = parse(restate(d));
    assert.ok(p.ok, restate(d) + JSON.stringify(p.issues));
    assert.equal(sorted(p.deal), sorted(d));
  }
});
test('clauses that don’t make sense are refused', () => {
  assert.ok(build(BIG).ok);
  for (const [a, b] of [
    ['2 of', '4 of'],
    ['2 of', '0 of'],
    ['Elena approve', 'Cara approve'],
    ['Elena approve', 'Ana approve'],
    ['up to 20%', 'up to 2%'],
    ['up to 20%', 'up to 101%'],
    ['after 60 days', 'after 200 days'],
    ['Hold back 10%', 'Hold back 51%'],
    ['Kim settles', 'Ana settles'],
    ['Kim settles arguments', 'Kim settles arguments unless it rains'],
    ['Hold back 10%', 'Never hold back 10%'],
    ['Kim settles arguments.', 'Kim settles arguments. Lee settles arguments.'],
    ['Kim settles', 'Zoe approves. Kim settles'],
  ])
    assert.equal(build(BIG.replace(a, b)).ok, false, b);
  assert.equal(
    parse('Pay Ana $500 when it is done. Kim settles arguments.').issues.some(i => i.level === 'question'),
    true,
  );
});

async function world(d) {
  const eth = d.asset === 'eth',
    c = await chain(1000),
    sim = simulate(d),
    who = {},
    addr = n => (who[n] ??= n === 'Chainlink' ? at(900) : at(100 + Object.keys(who).length)),
    S = sim.state;
  const tok = await c.deploy(at(99), tokens.Token),
    args = [
      addr(d.payer),
      addr(d.payee),
      ...(d.votes ? [d.votes.who.map(addr)] : d.approver !== d.payer ? [addr(d.approver)] : []),
      ...(d.judge ? [addr(d.judge)] : []),
      tok.address,
      ...(d.weather || d.cost ? [at(900), at(901)] : []),
    ],
    k = await c.deploy(at(99), compileAll({ 'p.sol': solidity(d) }).Project, args);
  await c.call(addr(d.payer), tok, 'mint', [addr(d.payer), RICH]);
  await c.call(addr(d.payer), tok, 'approve', [k.address, RICH]);
  const log = [restate(d)];
  const META = '0x' + '11'.repeat(42) + at(901).slice(2),
    w = {
      c,
      sim,
      async report(what, v, from = 'Chainlink', meta = META) {
        return w.act(
          `report ${from} ${what} ${v}`,
          meta === META ? sim.onReport(from, what, v) : { ok: false, why: 'not our workflow' },
          from,
          'onReport',
          [meta, AbiCoder.defaultAbiCoder().encode(['uint256', 'int256'], [what, v])],
        );
      },
      S,
      k,
      addr,
      log,
      go(s) {
        c.now += s;
        sim.wait(s);
      },
      async act(name, mine, who_, fn, a = []) {
        const t = await c.call(addr(who_), k, fn, a);
        log.push(`${name}: ${mine.ok ? 'ok' : mine.why}`);
        assert.equal(t.ok, mine.ok, log.join('\n') + '\nEVM: ' + (t.why || 'ok'));
        if (!mine.ok) assert.equal(t.why, mine.why, log.join('\n'));
        return mine;
      },
      async check() {
        assert.equal(await c.view(k, 'left'), S.left, log.join('\n'));
        let sum = S.left;
        for (const n of Object.keys(who)) {
          const o = S.owed[n] || 0n;
          sum += o;
          assert.equal(await c.view(k, 'owed', [addr(n)]), o, n + '\n' + log.join('\n'));
        }
        assert.equal(sum, S.held);
        assert.equal(await c.view(tok, 'balanceOf', [k.address]), S.held);
      },
    };
  return w;
}
test(`${GAMES} random projects: the contract and the simulator agree, and no money appears or disappears`, async () => {
  const r = rng(SEED),
    seen = {};
  for (let g = 0; g < GAMES; g++) {
    const d = { ...randomProject(r), asset: 'usd' },
      w = await world(d),
      { sim, S } = w,
      all = [...new Set([d.payer, d.payee, ...sim.voters, d.judge, 'Nobody'].filter(Boolean))],
      tag = async (...a) => {
        const x = await w.act(...a);
        seen[a[3] + (x.ok ? '' : ': ' + x.why)] = 1;
      };
    if (r.f() < 0.9) await tag('fund', sim.fund(d.payer), d.payer, 'fund');
    await tag('fund', sim.fund(d.payer), d.payer, 'fund');
    for (let i = 0; i < 45; i++) {
      const x = r.f(),
        p = r.pick(all),
        s = r.int(0, d.milestones.length);
      if (sim.onReport && r.f() < 0.2) {
        const v = r.pick([4, 4, 3, 3, 2]),
          y = await w.report(
            v,
            v === 3 ? r.int(-500, 5000) : Math.max(-1, S.extraDays + r.int(-1, 3)),
            r.f() < 0.95 ? 'Chainlink' : p,
          );
        seen['onReport' + (y.ok ? '' : ': ' + y.why)] = 1;
        await w.check();
        continue;
      }
      if (x < 0.2) w.go(r.pick([1, 3600, 86400, 86400, 3 * 86400, seconds(d.refundAfter)]) * (r.f() < 0.9 ? 1 : 2));
      else if (x < 0.55) {
        const v = r.f() < 0.85 ? r.pick(sim.voters) : p;
        await tag(`approve ${v} ${s}`, sim.approve(v, s), v, 'approve', [s]);
      } else if (x < 0.65) await tag('refund', sim.refund(p), p, 'refund');
      else if (x < 0.75) await tag(`withdraw ${p}`, sim.withdraw(p), p, 'withdraw');
      else if (x < 0.85 && d.hold) await tag(`release ${s}`, sim.releaseHeld(s), p, 'releaseHeld', [s]);
      else if (d.judge) {
        const y = r.f(),
          z = (S.left * BigInt(r.int(0, 11))) / 10n;
        if (y < 0.3) await tag(`freeze ${p}`, sim.freeze(p), p, 'freeze');
        else if (y < 0.7) {
          const q = r.f() < 0.6 ? d.judge : p;
          await tag(`rule ${q} ${z}`, sim.rule(q, z), q, 'rule', [z]);
        } else {
          if (r.f() < 0.3) w.go(30 * 86400);
          await tag('unfreeze', sim.unfreeze(), p, 'unfreeze');
        }
      }
      await w.check();
    }
  }
  console.log('# ' + Object.keys(seen).sort().join(', '));
});
test('edges: penalties step on the second, votes count once, and the last vote pays', async () => {
  const w = await world(build(BIG).deal),
    D = 10n ** 6n,
    day = 86400,
    { sim, S } = w;
  await w.act('fund', sim.fund('Ben'), 'Ben', 'fund');
  w.go(60 * day);
  assert.equal(sim.penalty(), 0);
  assert.equal(await w.c.view(w.k, 'penalty'), 0n);
  for (const [s, p] of [
    [1, 500],
    [7 * day - 1, 500],
    [1, 1000],
    [14 * day, 2000],
    [30 * day, 2000],
  ]) {
    w.go(s);
    assert.equal(sim.penalty(), p);
    assert.equal(await w.c.view(w.k, 'penalty'), BigInt(p));
  }
  const vote = (n, i) => w.act(`${n} votes`, sim.approve(n, i), n, 'approve', [i]);
  assert.equal((await vote('Cara', 0)).vote, 1);
  assert.equal((await vote('Cara', 0)).why, 'already voted');
  assert.equal((await vote('Ben', 0)).why, 'only approver');
  await vote('Dev', 0);
  assert.equal(S.owed.Ben, 4000n * D);
  assert.equal(S.owed.Ana, 14400n * D);
  assert.equal(S.heldPart[0], 1600n * D);
  assert.equal((await vote('Elena', 0)).why, 'already released');
  w.go(30 * day - 1);
  assert.equal((await w.act('early', sim.releaseHeld(0), 'Ana', 'releaseHeld', [0])).why, 'too early');
  w.go(1);
  await w.act('held', sim.releaseHeld(0), 'Ana', 'releaseHeld', [0]);
  assert.equal(S.owed.Ana, 16000n * D);
  await w.act('freeze', sim.freeze('Ana'), 'Ana', 'freeze');
  assert.equal((await vote('Dev', 1)).why, 'frozen');
  await w.act('rule', sim.rule('Kim', 10000n * D), 'Kim', 'rule', [10000n * D]);
  assert.equal(S.owed.Ana, 26000n * D);
  assert.equal(S.owed.Ben, 24000n * D);
  assert.equal(S.left, 0n);
  for (const n of ['Ana', 'Ben']) await w.act('out', sim.withdraw(n), n, 'withdraw');
  assert.equal(S.held, 0n);
  await w.check();
});
test('ETH versions compile without warnings too', () => {
  const r = rng(9);
  for (let i = 0; i < 15; i++) compileAll({ 'p.sol': solidity({ ...randomProject(r), asset: 'eth' }) });
});
test('edges: each side can only argue once, and a judge can award everything', async () => {
  const w = await world(build(BIG).deal),
    { sim, S } = w;
  await w.act('fund', sim.fund('Ben'), 'Ben', 'fund');
  await w.act('freeze', sim.freeze('Ben'), 'Ben', 'freeze');
  w.go(30 * 86400 - 1);
  assert.equal((await w.act('thaw', sim.unfreeze(), 'Zed', 'unfreeze')).why, 'too early');
  w.go(1);
  await w.act('thaw', sim.unfreeze(), 'Zed', 'unfreeze');
  assert.equal((await w.act('again', sim.freeze('Ben'), 'Ben', 'freeze')).why, 'one argument each');
  await w.act('freeze', sim.freeze('Ana'), 'Ana', 'freeze');
  assert.equal(
    (await w.act('greedy', sim.rule('Kim', S.left + 1n), 'Kim', 'rule', [S.left + 1n])).why,
    'more than is left',
  );
  const all = S.left;
  assert.ok((await w.act('all', sim.rule('Kim', all), 'Kim', 'rule', [all])).ok);
  assert.equal(S.owed.Ana, 50000n * 10n ** 6n);
  await w.check();
});
test('the line-by-line picture points at the line that refused', () => {
  const r = rng(4),
    kinds = {};
  for (let g = 0; g < 400; g++) {
    const d = g % 2 ? randomProject(r) : randomDeal(r),
      code = solidity(d),
      sim = simulate(d);
    let ok = 0;
    const moves = {
      fund: () => sim.fund(r.pick([d.payer, 'Zed'])),
      approve: () =>
        sim.approve(
          r.pick([...(sim.voters || [d.approver]), 'Zed']),
          r.int(0, (d.milestones?.length || 1) - (r.f() < 0.9 ? 1 : 0)),
        ),
      refund: () => sim.refund(d.payer),
      claim: () => sim.claim(d.payee),
      cancel: () => sim.cancel(d.payer),
      release: () => sim.release(0),
      withdraw: () => sim.withdraw(r.pick([d.payer, d.payee])),
      freeze: () => sim.freeze(d.payer),
      rule: () => sim.rule(d.judge, 0n),
      unfreeze: () => sim.unfreeze(),
      releaseHeld: () => sim.releaseHeld(0),
    };
    for (const [fn, go] of [...Object.entries(moves), ...Object.entries(moves)]) {
      if (!sim[fn] || !code.includes(`function ${fn}(`)) continue;
      if (sim.wait && r.f() < 0.2) sim.wait(r.int(1, 5) * 86400);
      const x = go(),
        rows = trace(code, fn, x),
        bad = rows.filter(y => y.state === 'no');
      assert.equal(bad.length, x.ok ? 0 : 1, `${fn} ${x.why}\n${restate(d)}`);
      if (!x.ok) assert.ok(rows.at(-1) === bad[0] || rows.at(-1).state === 'skipped');
      for (const y of rows) {
        assert.equal(code.split('\n')[y.line - 1].trim(), y.code);
        if (y.why) assert.notEqual(y.text, y.why, y.why);
      }
      kinds[fn + x.ok] = 1;
    }
  }
  assert.ok(Object.keys(kinds).length > 18, Object.keys(kinds).join());
});
test('you’re warned if the AI puts you in someone else’s deal', () => {
  assert.equal(swapped('Ben pays me $5 when done.', 'ben is paying ana 5 bucks when done'), true);
  assert.equal(swapped('Ben pays Ana $5 when done.', 'ben is paying ana 5 bucks'), false);
  assert.equal(swapped('The client pays me $5 when done.', 'my client owes 5 when done'), false);
  assert.equal(swapped('I pay Ana $5.', 'im paying ana 5'), false);
});
test('edges: weather moves the dates, and a price rise is paid from the reserve', async () => {
  const w = await world(
      build(
        BIG +
          ' Each bad weather day from Chainlink adds a day to the deadlines, up to 10 days. If steel goes up more than 10%, pay the extra, up to 5%.',
      ).deal,
    ),
    D = 10n ** 6n,
    { sim, S } = w;
  assert.equal(sim.total, 52500n * D);
  await w.act('fund', sim.fund('Ben'), 'Ben', 'fund');
  await w.report(4, 3);
  assert.equal((await w.report(4, 2)).why, "the count can't go down");
  w.go(63 * 86400);
  assert.equal(sim.penalty(), 0);
  assert.equal(await w.c.view(w.k, 'penalty'), 0n);
  w.go(1);
  assert.equal(await w.c.view(w.k, 'penalty'), 500n);
  await w.report(4, 99);
  assert.equal(S.extraDays, 10);
  assert.equal(await w.c.view(w.k, 'extraDays'), 10n);
  assert.equal(await w.c.view(w.k, 'penalty'), 0n);
  await w.report(3, 1000);
  assert.equal(await w.c.view(w.k, 'extraPart'), 0n);
  await w.report(3, 1001);
  assert.equal(await w.c.view(w.k, 'extraPart'), 1n);
  await w.report(3, 1300);
  for (const n of ['Cara', 'Dev']) await w.act(n, sim.approve(n, 0), n, 'approve', [0]);
  assert.equal(S.owed.Ana, (20600n * D * 9n) / 10n);
  assert.equal(S.owed.Ben, 400n * D);
  await w.check();
  assert.equal((await w.report(3, 5, 'Ben')).why, 'only Chainlink');
  await w.report(3, 5, 'Chainlink', '0x' + '11'.repeat(42) + at(5).slice(2));
  await w.report(3, 9000);
  assert.equal(await w.c.view(w.k, 'extraPart'), 500n);
  w.go(190 * 86400 - 63 * 86400 - 2);
  assert.equal((await w.act('early', sim.refund('Ben'), 'Ben', 'refund')).why, 'too early');
  w.go(1);
  await w.act('refund', sim.refund('Ben'), 'Ben', 'refund');
  assert.equal(S.owed.Ben, 400n * D + 31500n * D);
  await w.check();
});
test('you’re warned about people you never mentioned', () => {
  for (const [deal, said, want] of [
    ['Ana, Ben and Cara pool their money.', 'me, ben and cara', ['Ana']],
    [
      'The venue sells 100 tickets called Cow Night for $20 each. I get 10% of every resale.',
      'sell 100 tickets',
      ['the venue'],
    ],
    [
      'The insurer covers me for $500. I pay $25 for it. Pay out if the flight delay is above 120 minutes. Cover ends after 7 days.',
      'my flight',
      [],
    ],
    ['Ben pays Ana $2,000 in ETH when the site is live. Refund Ben after 60 days.', 'ben pays ana', []],
    ['Make 100 coins called Moo Money with the symbol MOO. I get the coins.', 'a coin', []],
    ['The client pays me $5 when the logo is done. The client approves.', 'my client', []],
  ])
    assert.deepEqual(strangers(deal, said), want, deal);
});
