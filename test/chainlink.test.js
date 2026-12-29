// ChainlinkFeed and PowerIndexFeed, on an Ethereum virtual machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AbiCoder, concat, id, zeroPadValue } from 'ethers';
import { agree, chainlinkFeed, clock, feed, quorum } from '../energy/model.js';
import { at, chain, compileAll, energySources } from './chain.js';
import { rng } from './random.js';

const POWERINDEX = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract Index { // answers the same question as github.com/wollbo/powerindex, with none of its code
  struct C { bytes32 h; int256 v; address r; uint64 t; } mapping(bytes32 => C) m;
  function set(bytes32 i, bytes32 a, uint32 d, int256 v) external { m[keccak256(abi.encode(i, a, d))] = C(0, v, msg.sender, 1); }
  function commitments(bytes32 i, bytes32 a, uint32 d) external view returns (bytes32, int256, address, uint64) { C memory c = m[keccak256(abi.encode(i, a, d))]; return (c.h, c.v, c.r, c.t); }
}`;
const art = compileAll({ ...energySources(), 'Index.sol': POWERINDEX }),
  code = AbiCoder.defaultAbiCoder(),
  H = 490000,
  D = 1_000_000n,
  GAMES = Number(process.env.GAMES || 40),
  SEED = Number(process.env.SEED || 11);
const FORWARDER = at(1),
  US = at(2),
  THEM = at(3),
  REP = [at(4), at(5), at(6)],
  PRICE = 1,
  METER = 2;
const meta = (owner, extra = '0x0001') => concat([id('workflow'), '0x' + 'ab'.repeat(10), owner, extra]),
  pack = (first, asked, values) => code.encode(['uint256', 'uint64', 'int256[]'], [first, asked, values]);

async function world({ owner = US, wait = 7 * 86400, lowest = -500n * D, highest = 5000n * D } = {}) {
  const c = await chain(H),
    clk = clock(H),
    fk = await c.deploy(at(9), art.Feed, [REP]),
    fd = feed(clk);
  const k = await c.deploy(at(9), art.ChainlinkFeed, [
      FORWARDER,
      owner ?? at(0).replace(/.*/, '0x' + '0'.repeat(40)),
      PRICE,
      fk.address,
      wait,
      lowest,
      highest,
    ]),
    m = chainlinkFeed(clk, fd, { owner: owner ? 'us' : null, series: PRICE, wait, lowest, highest });
  const w = {
    c,
    clk,
    fk,
    fd,
    k,
    m,
    log: [],
    go(s) {
      c.now += s;
      clk.t += s;
    },
    async same(name, mine, theirs) {
      w.log.push(`${name}: ${mine.ok ? 'ok' : mine.why}`);
      assert.equal(theirs.ok, mine.ok, `${w.log.join('\n')}\nEVM: ${theirs.why}`);
      if (!mine.ok) assert.equal(theirs.why, mine.why, w.log.join('\n'));
      return mine.ok;
    },
    report(first, asked, values, from = 'forwarder', who = 'us') {
      return c
        .call(from === 'forwarder' ? FORWARDER : at(77), k, 'onReport', [
          meta(who === 'us' ? US : THEM),
          pack(first, asked, values),
        ])
        .then(r => w.same(`report ${first} ${asked} ${values}`, m.onReport(from, who, first, asked, values), r));
    },
    async read(s, h) {
      const mine = m.read(s, h),
        r = await c.call(at(9), k, 'read', [s, h]);
      if (await w.same(`read ${s} ${h}`, mine, r))
        assert.equal(k.iface.decodeFunctionResult('read', r.ret)[0], mine.value, w.log.join('\n'));
      return mine;
    },
  };
  return w;
}

test(`${GAMES} random histories: the contract and the model agree`, async () => {
  const r = rng(SEED);
  for (let g = 0; g < GAMES; g++) {
    const w = await world({ wait: r.pick([0, 7200, 86400]), owner: r.pick([US, US, null]) });
    for (let i = 0; i < 30; i++) {
      if (r.f() < 0.5)
        await w.report(
          H + r.int(-3, 3),
          w.clk.t - r.pick([0, 0, 60, 9000]),
          Array.from({ length: r.int(0, 5) }, () =>
            r.f() < 0.02 ? 5001n * D : BigInt(r.pick([45, 45, 45, -20, r.int(-500, 5000)])) * D,
          ),
          r.f() < 0.95 ? 'forwarder' : 'someone',
          r.f() < 0.93 ? 'us' : 'them',
        );
      else if (r.f() < 0.4) w.go(r.pick([60, 3600, 7200, 40000]));
      else await w.read(r.f() < 0.9 ? PRICE : METER, H + r.int(-3, 7));
    }
  }
});

test('a correction inside the window counts, and one after it doesn’t', async () => {
  const w = await world(),
    asked = H * 3600;
  await w.report(H, asked, [450n * D]);
  assert.equal((await w.read(PRICE, H)).why, 'not final');
  w.go(2 * 86400);
  await w.report(H, w.clk.t, [45n * D]);
  w.go(3600 + 5 * 86400 - 1);
  assert.equal((await w.read(PRICE, H)).ok, false);
  w.go(1);
  assert.equal((await w.read(PRICE, H)).value, 45n * D);
  await w.report(H, w.clk.t, [99n * D]);
  assert.equal((await w.read(PRICE, H)).value, 45n * D);
});
test('an old report can’t undo a correction', async () => {
  const w = await world();
  await w.report(H, H * 3600 + 50, [45n * D]);
  await w.report(H, H * 3600 + 10, [450n * D]);
  await w.report(H, H * 3600 + 50, [451n * D]);
  w.go(9 * 86400);
  assert.equal((await w.read(PRICE, H)).value, 45n * D);
});
test('limits are inclusive, and one bad price refuses the whole report', async () => {
  const w = await world();
  await w.report(H, 1, [-500n * D, 5000n * D]);
  await w.report(H + 5, 1, [45n * D, 5000n * D + 1n]);
  await w.report(H + 5, 1, [-500n * D - 1n]);
  w.go(30 * 86400);
  assert.equal((await w.read(PRICE, H + 5)).ok, false);
  assert.equal((await w.read(PRICE, H + 1)).value, 5000n * D);
});
test('short or stranger metadata is refused, and the simulator’s empty metadata works only without an owner', async () => {
  const w = await world(),
    s = await world({ owner: null }),
    body = pack(H, 1, [1n]),
    send = (x, m) => x.c.call(FORWARDER, x.k, 'onReport', [m, body]);
  assert.equal((await send(w, '0x')).why, 'not our workflow');
  assert.equal((await send(w, meta(US, '0x').slice(0, -2))).why, 'not our workflow');
  assert.ok((await send(w, meta(US, '0x'))).ok);
  assert.ok((await send(s, '0x')).ok);
});
test('meters still come from the other feed', async () => {
  const w = await world();
  w.go(7200);
  for (const i of [0, 1]) {
    await w.c.call(REP[i], w.fk, 'report', [METER, H, 90n]);
    w.fd.report(i, METER, H, 90n);
  }
  assert.equal((await w.read(METER, H)).value, 90n);
});
test('the forwarder can tell this contract takes reports', async () => {
  const { c, k } = await world();
  for (const [x, yes] of [
    ['0x01ffc9a7', true],
    [id('onReport(bytes,bytes)').slice(0, 10), true],
    ['0xffffffff', false],
  ])
    assert.equal(await c.view(k, 'supportsInterface', [x]), yes);
});
test('nine days of prices fit in one report', async () => {
  const { c, k } = await world();
  const send = async (t, v) => {
    const r = await c.call(FORWARDER, k, 'onReport', [meta(US), pack(H, t, Array(224).fill(v))]);
    assert.ok(r.ok, r.why);
    return c.gas;
  };
  const first = await send(1, 45n * D),
    again = await send(2, 45n * D);
  console.log(`# gas for 224 hours: first ${first}, repeat ${again}`);
  assert.ok(first < 8_000_000n);
});

test('a network of seven needs five to match', () => {
  assert.deepEqual([4, 7, 10, 13].map(quorum), [3, 5, 7, 9]);
  for (let bad = 0; bad <= 7; bad++)
    assert.equal(
      agree([...Array(7 - bad).fill(45n), ...Array(bad).fill(300n)]),
      bad <= 2 ? 45n : bad < 5 ? null : 300n,
    );
});

test('PowerIndex: every hour lands on the right Nordic day, through every clock change', async () => {
  const c = await chain(H),
    k = await c.deploy(at(9), art.PowerIndexFeed, [at(8), ['SE3'], at(7)]),
    f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' });
  const check = async h =>
    assert.equal(
      Number(await c.view(k, 'deliveryDate', [h])),
      Number(f.format(h * 3600e3).replace(/-/g, '')),
      new Date(h * 3600e3).toISOString(),
    );
  const r = rng(SEED);
  for (let i = 0; i < 1500; i++) await check((r.int(Date.UTC(2020, 0, 1), Date.UTC(2160, 0, 1)) / 3600e3) | 0);
  for (let y = 2024; y < 2036; y++)
    for (const [m, last] of [
      [2, 31],
      [9, 31],
    ]) {
      const sunday = last - new Date(Date.UTC(y, m, last)).getUTCDay();
      for (let h = -30; h < 30; h++) await check(Date.UTC(y, m, sunday) / 3600e3 + h);
    }
});
test('PowerIndex: reads a day’s price for its area, and passes on everything else', async () => {
  const w = await world(),
    x = await w.c.deploy(at(9), art.Index),
    k = await w.c.deploy(at(9), art.PowerIndexFeed, [x.address, ['SE3', 'FI'], w.fk.address]),
    noon = Date.UTC(2026, 2, 28, 12) / 3600e3,
    SE3 = BigInt(id('SE3')),
    FI = BigInt(id('FI'));
  assert.equal(await w.c.view(k, 'areaSeries', ['SE3']), SE3);
  await w.c.call(at(9), x, 'set', [id('NORDPOOL_DAYAHEAD_VWAP_V1'), id('SE3'), 20260328, 30439341n]);
  assert.equal(await w.c.view(k, 'read', [SE3, noon]), 30439341n);
  for (const [s, h] of [
    [SE3, noon + 24],
    [FI, noon],
  ])
    assert.equal((await w.c.call(at(9), k, 'read', [s, h])).why, 'not final');
  w.go(7200);
  for (const i of [0, 1]) await w.c.call(REP[i], w.fk, 'report', [METER, H, 7n]);
  assert.equal(await w.c.view(k, 'read', [METER, H]), 7n);
});
