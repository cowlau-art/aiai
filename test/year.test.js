// The data center's year, checked against numbers worked out separately in Python with numpy, and against the contract itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOURS, START, capture, load, local, year } from '../energy/year.js';
import { clock, feed, swap } from '../energy/model.js';
import { at, chain, compileAll, energySources } from './chain.js';

const data = load(JSON.parse(readFileSync(new URL('../energy/caiso.json', import.meta.url), 'utf8'))),
  near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} is not ${b}`);

test('matches an independent calculation', () => {
  near(capture(data.price.SP15, data.solarSP15), 15.957908249541886);
  near(capture(data.price.SP15, data.windSP15), 30.122996050637795);
  near(capture(data.price.NP15, data.windNP15), 33.10124161962595);
  near(year(data, { solar: 1 }).hourly, 0.44677719531634513);
  near(year(data, { solar: 0.5, wind: 0.5 }).hourly, 0.7139319032999731);
  const r = year(data, {
    solar: 0.6,
    wind: 0.7,
    zone: 'NP15',
    solarPrice: 30,
    windPrice: 40,
    flexMw: 15,
    trigger: 100,
  });
  near(r.hourly, 0.7397402548961493);
  near(r.net, 38041786.51288615);
  assert.equal(r.flexHours, 41);
  near(r.open, 26514836);
});
test('monthly bills add up to the year, and a battery never makes power', () => {
  for (const battery of [0, 60, 200]) {
    const o = { solar: 0.8, wind: 0.7, battery, solarPrice: 25, windPrice: 41, flexMw: 20, trigger: 90 },
      r = year(data, o);
    near(
      r.months.reduce((a, m) => a + m.net, 0),
      r.net,
    );
    assert.ok(r.hourly * r.used <= r.yearly * r.used + 1e-6);
  }
});
test('clock changes land on the right hours', () => {
  assert.deepEqual(
    [0, 25, 26, 3050, 3051, HOURS - 1].map(i => `${local(i).label} ${local(i).hour}`),
    ['Nov 1 0', 'Nov 2 1', 'Nov 2 1', 'Mar 8 1', 'Mar 8 3', 'Oct 31 23'],
  );
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
  });
  for (let i = 0; i < HOURS; i += 7)
    assert.equal(
      f
        .format((START + i) * 3600e3)
        .replace(', ', ' ')
        .replace(/ 0?(\d+)$/, ' $1'),
      `${local(i).label} ${local(i).hour}`,
    );
});

const D = 1_000_000n,
  price = i => BigInt(Math.round(data.price.SP15[i] * 1e6)),
  wind = i => BigInt(Math.round(data.windSP15[i] * 876000) * 1000);
test('settling the whole year through the swap gives the same answer as the bill', () => {
  const clk = clock(START - 1),
    fd = feed(clk),
    m = swap(clk, fd, {
      strike: 35n * D,
      firstHour: START,
      hourCount: HOURS,
      margin: 10n ** 9n * D,
      minimum: 1n,
      cure: 0,
      skipNegative: false,
      priceSeries: 1,
      meterSeries: 2,
    });
  m.join(0);
  m.join(1);
  let total = 0n,
    exact = 0;
  for (let i = 0; i < HOURS; i++) {
    clk.t = (START + i + 1) * 3600;
    for (const r of [0, 1]) {
      fd.report(r, 1, START + i, price(i));
      fd.report(r, 2, START + i, wind(i));
    }
    const r = m.settle();
    assert.ok(r.ok);
    total += r.toBuyer;
    exact += ((data.price.SP15[i] - 35) * Number(wind(i))) / 1000;
  }
  assert.equal(m.state.status, 'Done');
  near(Number(total) / 1e6, exact, 1e-8);
  near(exact, year(data, { wind: 1, windPrice: 35 }).windSwap, 5e-4); // the meter counts whole MWh here
});
test('the October heat wave settles the same on an Ethereum virtual machine', async () => {
  const art = compileAll(energySources()),
    tokens = compileAll({ 't.sol': readFileSync(new URL('./contracts/Tokens.sol', import.meta.url), 'utf8') });
  let a = 0;
  while (local(a).label !== 'Oct 5' || local(a).hour) a++;
  const H = START + a,
    n = 48,
    who = [at(100), at(101)],
    rep = [at(1), at(2), at(3)];
  const c = await chain(H - 1),
    tok = await c.deploy(at(99), tokens.Token),
    fk = await c.deploy(at(99), art.Feed, [rep]),
    clk = clock(H - 1),
    fd = feed(clk);
  const t = {
      strike: 40n * D,
      firstHour: H,
      hourCount: n,
      margin: 500000n * D,
      minimum: 100n * D,
      cure: 3600,
      skipNegative: false,
      priceSeries: 1,
      meterSeries: 2,
    },
    m = swap(clk, fd, t),
    k = await c.deploy(at(99), art.PowerSwap, [
      tok.address,
      [...who, fk.address, 1, 2, t.strike, H, n, t.margin, t.minimum, t.cure, false],
    ]);
  for (const [i, p] of who.entries()) {
    await c.call(p, tok, 'mint', [p, t.margin]);
    await c.call(p, tok, 'approve', [k.address, t.margin]);
    assert.ok((await c.call(p, k, 'join')).ok);
    m.join(i);
  }
  for (let i = 0; i < n; i++) {
    c.now = clk.t = (H + i + 1) * 3600;
    for (const r of [0, 1])
      for (const [s, v] of [
        [1, price(a + i)],
        [2, wind(a + i)],
      ]) {
        fd.report(r, s, H + i, v);
        assert.ok((await c.call(rep[r], fk, 'report', [s, H + i, v])).ok);
      }
    assert.ok(m.settle().ok);
    assert.ok((await c.call(at(9), k, 'settle')).ok);
  }
  assert.equal(await c.view(k, 'held', [0]), m.state.held[0]);
  assert.ok(m.state.held[0] > t.margin);
  assert.equal(m.state.status, 'Done');
});
