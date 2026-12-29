// The nine bigger kinds. Random deals of each kind are written out, read back, compiled, and played beside the simulator by
// random people pressing random buttons, with random prices and reports from a stand-in for Chainlink.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AbiCoder } from 'ethers';
import { parse, restate, simulate, solidity } from '../src/index.js';
import { KINDS } from '../src/kinds.js';
import { trace } from '../src/trace.js';
import { at, chain, compileAll } from './chain.js';
import { rng } from './random.js';

const GAMES = Number(process.env.GAMES || 12),
  STEPS = Number(process.env.STEPS || 70),
  SEED = Number(process.env.SEED || 1),
  RICH = 10n ** 36n,
  abi = AbiCoder.defaultAbiCoder(),
  file = f => readFileSync(new URL('./contracts/' + f, import.meta.url), 'utf8');
const T = compileAll({ 't.sol': file('Tokens.sol') }).Token,
  P = compileAll({ 'p.sol': file('PriceFeed.sol') }).PriceFeed,
  FORWARDER = at(900),
  OWNER = at(901);
const dice = seed => {
  const r = rng(seed);
  return {
    ...r,
    cash: () => String(BigInt(r.int(1, 999999)) * r.pick([1n, 10n ** 4n, 10n ** 6n])),
    coins: () => String(BigInt(r.int(1, 99999)) * r.pick([10n ** 9n, 10n ** 14n, 10n ** 16n])),
    days: hi => ({ n: r.int(1, hi), unit: r.pick(['hour', 'day']) }),
  };
};
const only = (process.env.KIND || '').split(',').filter(Boolean),
  all = Object.values(KINDS).filter(k => !only.length || only.includes(k.id)),
  sorted = o =>
    JSON.stringify(o, (k, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
    );
const fields = d => {
  const { kind, left, refundTo, buyer, payer, taker, insurer, covered, ...x } = d;
  return x;
};

for (const k of all)
  test(`${k.id}: 500 random deals survive being written out and read back`, () => {
    const r = dice(SEED);
    for (let i = 0; i < 500; i++) {
      const d = { kind: k.id, ...k.random(r) },
        t = restate(d),
        p = parse(t);
      assert.ok(p.ok, t + JSON.stringify(p.issues));
      assert.equal(restate(p.deal), t);
      assert.equal(sorted(fields(p.deal)), sorted(fields(d)));
      assert.equal(solidity(p.deal), solidity(d));
    }
  });

export async function world(d) {
  const k = KINDS[d.kind],
    c = await chain(1000),
    code = solidity(d),
    art = Object.values(compileAll({ 'k.sol': code })).find(a => a.size > 0),
    who = {},
    B = simulate(d),
    t0 = c.now,
    log = [restate(d)];
  const addr = n => (who[n] ??= n === 'Chainlink' ? FORWARDER : at(100 + Object.keys(who).length)),
    tok = await c.deploy(at(99), T),
    feed = await c.deploy(at(99), P);
  const args = art.iface.deploy.inputs.map(i => {
      const n = i.name.slice(0, -1);
      if (n === 'token') return tok.address;
      if (n === 'feed') return feed.address;
      if (n === 'forwarder') return FORWARDER;
      if (n === 'workflowOwner') return OWNER;
      assert.ok(n in d, n);
      return Array.isArray(d[n]) ? d[n].map(addr) : addr(d[n]);
    }),
    K = await c.deploy(at(99), art, args);
  const ready = async n => {
      if (ready[n]) return;
      ready[n] = 1;
      const a = addr(n);
      await c.fundEth(a);
      await c.call(a, tok, 'mint', [a, RICH]);
      await c.call(a, tok, 'approve', [K.address, RICH]);
    },
    real = x => (x?.who ? addr(x.who) : typeof x === 'number' ? BigInt(x) : x);
  const meta = '0x' + '11'.repeat(32) + '22'.repeat(10) + OWNER.slice(2) + '0001';
  return {
    B,
    c,
    K,
    code,
    log,
    addr,
    tok,
    wait(s) {
      c.now += s;
      B.wait(s);
    },
    async price(v) {
      B.feed(v);
      await c.call(at(9), feed, 'set', [v]);
    },
    async go(m) {
      await ready(m.who);
      const S = B.S,
        had = [S.usd, S.eth],
        x = B.go(m),
        args =
          m.fn === 'onReport' ? [m.meta || meta, abi.encode(['uint256', 'int256'], m.args)] : (m.args || []).map(real),
        y = await c.call(addr(m.who), K, m.fn, args, m.value || 0n);
      log.push(`${m.who} ${m.fn}(${(m.args || []).map(a => a?.who || a)}) ${m.value || ''} → ${x.ok ? 'ok' : x.why}`);
      const L = log.join('\n');
      assert.equal(y.ok, x.ok, L + '\nEVM: ' + (y.why || 'ok'));
      if (!x.ok) assert.equal(y.why, x.why, L);
      if (!x.ok) assert.deepEqual([S.usd, S.eth], had);
      const rows = trace(code, m.fn, x);
      assert.ok(rows, m.fn);
      const bad = rows.filter(z => z.state === 'no');
      assert.equal(bad.length, x.ok ? 0 : 1, `${m.fn}: ${x.why}`);
      for (const z of rows) {
        assert.equal(code.split('\n')[z.line - 1].trim(), z.code);
        if (z.why) assert.notEqual(z.text, z.why, `no question for “${z.why}”`);
      }
      return x;
    },
    async check() {
      const S = B.S,
        L = log.join('\n');
      for (const [f, a, x] of B.views())
        assert.equal(
          String(await c.view(K, f, a.map(real))).toLowerCase(),
          String(x?.who ? addr(x.who) : x).toLowerCase(),
          `${f}\n${L}`,
        );
      assert.equal(await c.view(tok, 'balanceOf', [K.address]), S.usd, 'dollars\n' + L);
      assert.equal(await c.eth(K.address), S.eth, 'ETH\n' + L);
      for (const n of Object.keys(who)) {
        if (n === 'Chainlink' || !ready[n]) continue;
        assert.equal((await c.view(tok, 'balanceOf', [addr(n)])) - RICH, S.net[n] || 0n, n + '\n' + L);
        assert.equal((await c.eth(addr(n))) - 10n ** 40n, S.netEth[n] || 0n, n + '\n' + L);
      }
      for (const [f, o] of [
        ['owed', S.owed],
        ['owedEth', S.owedEth],
      ])
        if (K.iface.getFunction(f))
          for (const n of Object.keys(o)) assert.equal(await c.view(K, f, [addr(n)]), o[n], f + n + '\n' + L);
    },
  };
}
for (const k of all)
  test(`${k.id}: ${GAMES} random games, contract and simulator agree on everything`, async () => {
    const r = dice(SEED + 7),
      seen = {};
    for (let g = 0; g < GAMES; g++) {
      const d = { kind: k.id, ...k.random(r) },
        w = await world(d),
        { B } = w,
        fair = d.deposit ? (BigInt(d.floor || d.amount) * 10n ** 20n) / BigInt(d.deposit) : 3000n * 10n ** 8n;
      if (k.oracle === 'price' && r.f() < 0.9) await w.price(fair + 1n);
      for (let i = 0; i < STEPS; i++) {
        const x = r.f();
        if (x < 0.16) {
          w.wait(r.pick([1, 3600, 10800, 86400, ...B.jumps.map(j => j[1])]));
          if (k.oracle === 'price' && r.f() < 0.7)
            await w.price((fair * BigInt(r.pick([0, 50, 90, 99, 100, 101, 150]))) / 100n + BigInt(r.int(-1, 1)));
          continue;
        }
        B.refresh?.();
        const ms = B.moves();
        let m = { ...r.pick(ms) };
        if (B.facts && x < 0.4) {
          const f = r.pick(B.facts);
          m = { who: 'Chainlink', fn: 'onReport', args: r.f() < 0.85 ? f.args : [r.int(0, 3), r.int(-50, 50)] };
        } else {
          if (r.f() < 0.08) m.who = r.pick([...B.people, 'A stranger']);
          if (m.args && r.f() < 0.3)
            m.args = m.args.map(a =>
              typeof a === 'bigint'
                ? (a * BigInt(r.int(0, 30))) / 10n
                : typeof a === 'number' && r.f() < 0.5
                  ? Math.max(0, a + r.int(-1, 1))
                  : a,
            );
          if (m.value !== undefined && r.f() < 0.1) m.value += 1n;
        }
        const y = await w.go(m);
        seen[m.fn + (y.ok ? '' : ': ' + y.why)] = 1;
        if (i % 3 === 0) await w.check();
      }
      await w.check();
    }
    console.log(`# ${k.id}: ` + Object.keys(seen).sort().join(', '));
  });
const game = async (text, price) => {
    const p = parse(text);
    assert.ok(p.ok, JSON.stringify(p.issues));
    const w = await world(p.deal);
    if (price) await w.price(price);
    w.do = async (who, fn, args, value) => {
      const x = await w.go({ who, fn, args, value });
      await w.check();
      return x;
    };
    return w;
  },
  D = 10n ** 6n,
  X = 10n ** 18n,
  P8 = 10n ** 8n,
  day = 86400;
if (!only.length) {
  test('loan: healthy, exactly at the limit, one cent under, late, and an old price', async () => {
    const T =
        'Ben borrows $1,000 from Ana and leaves 1 ETH. Ben pays back $1,100 within 30 days. Ana can take the ETH if it’s worth less than $1,300.',
      open = async () => {
        const w = await game(T, 2000n * P8);
        await w.do('Ben', 'deposit', [], X);
        await w.do('Ana', 'lend');
        return w;
      };
    let w = await open();
    assert.equal((await w.do('Ana', 'takeDeposit')).why, 'the loan is healthy');
    await w.price(1300n * P8);
    assert.equal((await w.do('Ana', 'takeDeposit')).why, 'the loan is healthy');
    await w.price(1300n * P8 - 100n);
    assert.ok((await w.do('Ana', 'takeDeposit')).ok);
    assert.ok(w.B.S.owedEth.Ben > 0n);
    w = await open();
    w.wait(30 * day - 1);
    await w.price(5000n * P8);
    assert.equal((await w.do('Ana', 'takeDeposit')).why, 'the loan is healthy');
    w.wait(1);
    assert.ok((await w.do('Ana', 'takeDeposit')).ok);
    assert.equal(w.B.S.owedEth.Ana, (X * 1100n) / 5000n);
    w = await open();
    w.wait(10799);
    assert.equal((await w.do('Ana', 'takeDeposit')).why, 'the loan is healthy');
    w.wait(1);
    assert.equal((await w.do('Ana', 'takeDeposit')).why, 'old price');
    await w.price(0n);
    assert.equal((await w.do('Ana', 'takeDeposit')).why, 'no price');
    await w.price(500n * P8);
    await w.do('Ana', 'takeDeposit');
    assert.equal(w.B.S.owedEth.Ana, X);
    assert.equal(w.B.S.owedEth.Ben || 0n, 0n);
    w = await open();
    w.wait(40 * day);
    assert.ok((await w.do('Ben', 'repay')).ok);
    assert.equal(w.B.S.owedEth.Ben, X);
  });
  test('priced: exact change, a deposit that falls short, and an old price', async () => {
    const T =
      'Ben pays Ana $2,000 in ETH when the site is live. Ben approves. Ben leaves 1 ETH. Refund Ben after 60 days.';
    let w = await game(T, 4000n * P8);
    await w.do('Ben', 'fund', [], X);
    await w.do('Ben', 'approve');
    assert.equal(w.B.S.owedEth.Ana, X / 2n);
    assert.equal(w.B.S.owedEth.Ben, X / 2n);
    w = await game(T, 1500n * P8);
    await w.do('Ben', 'fund', [], X);
    w.wait(10800);
    assert.equal((await w.do('Ben', 'approve')).why, 'old price');
    await w.price(1500n * P8);
    await w.do('Ben', 'approve');
    assert.equal(w.B.S.owedEth.Ana, X);
    assert.equal(w.B.S.unpaid, 500n * D);
  });
  test('cover: exactly at the limit doesn’t pay, one hundredth over does, and only our workflow counts', async () => {
    const T =
        'Zed covers Ana for $5,000. Ana pays $200 for it. Pay out if the flight delay is above 120 minutes. Cover ends after 7 days.',
      w = await game(T);
    await w.do('Zed', 'fund');
    await w.do('Ana', 'buy');
    await w.do('Chainlink', 'onReport', [0, 12000]);
    assert.equal(w.B.S.settled, false);
    const o = w.B.F.onReport;
    w.B.F.onReport = () => ({ ok: false, why: 'not our workflow' });
    await w.go({ who: 'Chainlink', fn: 'onReport', args: [0, 99999], meta: '0x' + '11'.repeat(42) + at(5).slice(2) });
    await w.go({ who: 'Chainlink', fn: 'onReport', args: [0, 99999], meta: '0x' + '11'.repeat(61) });
    w.B.F.onReport = o;
    w.wait(7 * day - 1);
    assert.equal((await w.do('Zed', 'finish')).why, 'still covered');
    await w.do('Chainlink', 'onReport', [0, 12001]);
    assert.equal(w.B.S.owed.Ana, 5000n * D);
    assert.equal(await w.c.view(w.K, 'supportsInterface', ['0x01ffc9a7']), true);
    assert.equal(await w.c.view(w.K, 'supportsInterface', [w.K.iface.getFunction('onReport').selector]), true);
    assert.equal(await w.c.view(w.K, 'supportsInterface', ['0xffffffff']), false);
  });
  test('delivery: spoilage stops at its limit, even with an absurd count', async () => {
    for (const [n, cut] of [
      [0, 0n],
      [3, 1500n],
      [9, 4500n],
      [10, 5000n],
      [11, 5000n],
      [2 ** 50, 5000n],
    ]) {
      const w = await game(
        'The shop pays Ana $10,000 when Chainlink reports the delivery. Each hour above 8 degrees takes off 5%, up to 50%. Refund the shop after 30 days.',
      );
      await w.do('the shop', 'fund');
      await w.do('Chainlink', 'onReport', [2, n]);
      if (n) assert.equal((await w.do('Chainlink', 'onReport', [2, n - 1])).why, "the count can't go down");
      await w.do('Chainlink', 'onReport', [1, 0]);
      assert.equal(w.B.S.owed['the shop'] || 0n, cut * D);
    }
  });
  test('delivery: a limit that isn’t a whole number of hours, and the last second', async () => {
    const T =
      'The shop pays Ana $10,000 when Chainlink reports the delivery. Each hour below -5 degrees takes off 3%, up to 50%. Refund the shop after 30 days.';
    let w = await game(T);
    await w.do('the shop', 'fund');
    await w.do('Chainlink', 'onReport', [2, 17]);
    await w.do('Chainlink', 'onReport', [1, 0]);
    assert.equal(w.B.S.owed.Ana, 5000n * D);
    w = await game(T);
    await w.do('the shop', 'fund');
    w.wait(30 * day - 1);
    assert.equal((await w.do('the shop', 'refund')).why, 'too early');
    w.wait(1);
    assert.equal((await w.do('Chainlink', 'onReport', [1, 0])).why, 'too late');
    await w.do('the shop', 'refund');
  });
  test('pool: exactly the least they asked for is enough, one more isn’t', async () => {
    const w = await game('Ana opens a pool with 10 ETH and $30,000. Each trade pays 0.3%.');
    await w.do('Ana', 'open', [], 10n * X);
    const least = (1000n * D * 9970n * 10n * X) / (30000n * D * 10000n + 1000n * D * 9970n);
    assert.equal((await w.do('Ben', 'buyEth', [1000n * D, least + 1n])).why, 'price moved');
    assert.ok((await w.do('Ben', 'buyEth', [1000n * D, least])).ok);
    const B = w.B.S;
    assert.ok(B.c * B.d > 10n * X * 30000n * D);
    assert.ok((await w.do('Cara', 'sellEth', [0n], X)).ok);
  });
  test('wallet: a lost key, a false alarm, and a new day', async () => {
    const T =
        'Ana’s wallet can spend $500 a day. Bigger payments need 2 of Ben, Cara and Dev. They can replace a lost key after 3 days.',
      N = { who: 'New' },
      w = await game(T);
    await w.do('Ana', 'putIn', [10000n * D]);
    await w.do('Ana', 'spend', [{ who: 'the shop' }, 500n * D]);
    assert.equal((await w.do('Ana', 'spend', [{ who: 'the shop' }, 1n])).why, 'over the daily limit');
    w.wait(day - 1);
    assert.equal((await w.do('Ana', 'spend', [{ who: 'the shop' }, 1n])).why, 'over the daily limit');
    w.wait(1);
    assert.ok((await w.do('Ana', 'spend', [{ who: 'the shop' }, 500n * D])).ok);
    await w.do('Ben', 'replace', [N]);
    assert.equal((await w.do('Ana', 'finishReplace')).why, 'nothing waiting');
    await w.do('Cara', 'replace', [N]);
    assert.equal((await w.do('Dev', 'replace', [N])).why, 'already waiting');
    await w.do('Ana', 'stopReplace');
    await w.do('Ben', 'replace', [N]);
    await w.do('Cara', 'replace', [N]);
    await w.do('Ana', 'ask', [{ who: 'the shop' }, 9n * D]);
    w.wait(3 * day - 1);
    assert.equal((await w.do('New', 'finishReplace')).why, 'too early');
    w.wait(1);
    await w.do('New', 'finishReplace');
    assert.equal((await w.do('Ana', 'spend', [{ who: 'the shop' }, 1n])).why, 'only the owner');
    assert.equal((await w.do('Ben', 'agree', [1])).why, 'not the latest request');
    assert.ok((await w.do('New', 'spend', [{ who: 'the shop' }, 1n])).ok);
  });
  test('club: exactly half isn’t more than half, and a spent fund takes no new money', async () => {
    const w = await game(
        'Ana and Ben pool their money. A payment passes when more than 50% of the money says yes within 7 days. Anyone can leave with their share.',
      ),
      V = { who: 'the venue' };
    for (const n of ['Ana', 'Ben']) await w.do(n, 'putIn', [100n * D]);
    await w.do('Ana', 'suggest', [V, 200n * D]);
    await w.do('Ana', 'voteYes');
    assert.ok(w.B.S.vote);
    w.wait(7 * day - 1);
    assert.equal((await w.do('Cara', 'closeVote')).why, 'still voting');
    await w.do('Ben', 'voteYes');
    assert.equal(w.B.S.owed['the venue'], 200n * D);
    assert.equal((await w.do('Ana', 'putIn', [1n])).why, 'the fund is spent');
  });
  test('coin: an allowance runs out, and unclaimed coins go back on time', async () => {
    const w = await game(
      'Make 1,000 coins called Cow Coin with the symbol COW. Ben and Cara can each claim 100 within 2 days. Ana gets the rest.',
    );
    await w.do('Ana', 'approve', [{ who: 'Zed' }, 5n * X]);
    await w.do('Zed', 'transferFrom', [{ who: 'Ana' }, { who: 'Zed' }, 5n * X]);
    assert.equal(
      (await w.do('Zed', 'transferFrom', [{ who: 'Ana' }, { who: 'Zed' }, 1n])).why,
      'not allowed that much',
    );
    await w.do('Ben', 'claim');
    w.wait(2 * day - 1);
    assert.equal((await w.do('Ana', 'sweep')).why, 'too early');
    w.wait(1);
    assert.equal((await w.do('Cara', 'claim')).why, 'too late');
    await w.do('Ana', 'sweep');
    assert.equal(await w.c.view(w.K, 'balanceOf', [w.addr('Ana')]), 895n * X);
  });
  test('deals that don’t add up are refused', () => {
    for (const t of [
      'Zed covers Zed for $5. Zed pays $1 for it. Pay out if the rain is above 1 inches. Cover ends after 7 days.',
      'Ben borrows $1,000 from Ana and leaves 1 ETH. Ben pays back $900 within 30 days. Ana can take the ETH if it’s worth less than $1,300.',
      'Ben borrows $1,000 from Ana and leaves 1 ETH. Ben pays back $1,100 within 30 days. Ana can take the ETH if it’s worth less than $1,000.',
      'Ana opens a pool with $5 and $5. Each trade pays 1%.',
      'Ana’s wallet can spend $5 a day. Bigger payments need 3 of Ben and Cara.',
      'Ana’s wallet can spend $5 a day. Bigger payments need 1 of Ana and Cara.',
      'Make 100 coins called Moo with the symbol MOO. Ben and Cara can each claim 51 within 2 days. Ana gets the rest.',
      'Ana opens a pool with 1 ETH and $5. Each trade pays 1%. Never close it.',
    ])
      assert.equal(parse(t).ok, false, t);
  });
}
