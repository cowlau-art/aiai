// The data center's year, checked against numbers worked out separately in Python with numpy, and against the contract itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOURS, START, capture, load, local, year } from '../energy/year.js';
import { HOUR, clock, feed, swap } from '../energy/model.js';
import { at, compileAll, energySources, startChain, testContract } from './chain.js';

const data = load(JSON.parse(readFileSync(new URL('../energy/caiso.json', import.meta.url), 'utf8')));
const DOLLAR = 1_000_000n;
const near = (actual, expected, tolerance = 1e-9) => {
  const difference = Math.abs(actual - expected);
  assert.ok(difference <= tolerance * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);
};

test('matches an independent calculation', () => {
  near(capture(data.price.SP15, data.solarSP15), 15.957908249541886);
  near(capture(data.price.SP15, data.windSP15), 30.122996050637795);
  near(capture(data.price.NP15, data.windNP15), 33.10124161962595);
  near(year(data, { solar: 1 }).hourly, 0.44677719531634513);
  near(year(data, { solar: 0.5, wind: 0.5 }).hourly, 0.7139319032999731);
  const mixed = year(data, {
    solar: 0.6,
    wind: 0.7,
    zone: 'NP15',
    solarPrice: 30,
    windPrice: 40,
    flexMw: 15,
    trigger: 100,
  });
  near(mixed.hourly, 0.7397402548961493);
  near(mixed.net, 38041786.51288615);
  assert.equal(mixed.flexHours, 41);
  near(mixed.open, 26514836);
});

test('monthly bills add up to the year, and a battery never makes power', () => {
  const mix = { solar: 0.8, wind: 0.7, solarPrice: 25, windPrice: 41, flexMw: 20, trigger: 90 };
  for (const battery of [0, 60, 200]) {
    const result = year(data, { ...mix, battery });
    const monthly = result.months.reduce((sum, { net }) => sum + net, 0);
    near(monthly, result.net);
    assert.ok(result.hourly * result.used <= result.yearly * result.used + 1e-6);
  }
});

test('clock changes land on the right hours', () => {
  const sayHour = i => `${local(i).label} ${local(i).hour}`;
  assert.deepEqual([0, 25, 26, 3050, 3051, HOURS - 1].map(sayHour), [
    'Nov 1 0',
    'Nov 2 1',
    'Nov 2 1',
    'Mar 8 1',
    'Mar 8 3',
    'Oct 31 23',
  ]);
  const california = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
  });
  for (let i = 0; i < HOURS; i += 7) {
    const expected = california.format((START + i) * HOUR * 1000); // "Nov 1, 07"
    assert.equal(sayHour(i), expected.replace(', ', ' ').replace(/ 0?(\d+)$/, ' $1'));
  }
});

// The swap, on real prices and a 100 MW wind farm.
const [PRICE, METER] = [1, 2];
const priceAt = i => BigInt(Math.round(data.price.SP15[i] * 1e6));
const windAt = i => BigInt(Math.round(data.windSP15[i] * 100 * HOURS) * 1000); // kWh
const TERMS = { skipNegative: false, priceSeries: PRICE, meterSeries: METER };

test('settling the whole year through the swap gives the same answer as the bill', () => {
  const time = clock(START - 1);
  const readings = feed(time);
  const model = swap(time, readings, {
    ...TERMS,
    strike: 35n * DOLLAR,
    firstHour: START,
    hourCount: HOURS,
    margin: 10n ** 9n * DOLLAR,
    minimum: 1n,
    cure: 0,
  });
  model.join(0);
  model.join(1);
  let settled = 0n;
  let expected = 0;
  for (let i = 0; i < HOURS; i++) {
    time.t = (START + i + 1) * HOUR;
    for (const reporter of [0, 1]) {
      readings.report(reporter, PRICE, START + i, priceAt(i));
      readings.report(reporter, METER, START + i, windAt(i));
    }
    const result = model.settle();
    assert.ok(result.ok);
    settled += result.toBuyer;
    expected += ((data.price.SP15[i] - 35) * Number(windAt(i))) / 1000;
  }
  assert.equal(model.state.status, 'Done');
  near(Number(settled) / 1e6, expected, 1e-8);
  near(expected, year(data, { wind: 1, windPrice: 35 }).windSwap, 5e-4); // the meter counts whole MWh here
});

test('the October heat wave settles the same on an Ethereum virtual machine', async () => {
  const { Feed, PowerSwap } = compileAll(energySources());
  const { Token } = compileAll({ 'Tokens.sol': testContract('Tokens.sol') });
  let first = 0;
  while (local(first).label !== 'Oct 5' || local(first).hour) first++;
  const firstHour = START + first;
  const terms = {
    ...TERMS,
    strike: 40n * DOLLAR,
    firstHour,
    hourCount: 48,
    margin: 500_000n * DOLLAR,
    minimum: 100n * DOLLAR,
    cure: HOUR,
  };
  const DEPLOYER = at(99);
  const sides = [at(100), at(101)];
  const reporters = [at(1), at(2), at(3)];
  const chain = await startChain(firstHour - 1);
  const token = await chain.deploy(DEPLOYER, Token);
  const feedContract = await chain.deploy(DEPLOYER, Feed, [reporters]);
  const contract = await chain.deploy(DEPLOYER, PowerSwap, [
    token.address,
    [
      ...sides,
      feedContract.address,
      PRICE,
      METER,
      terms.strike,
      firstHour,
      terms.hourCount,
      terms.margin,
      terms.minimum,
      terms.cure,
      terms.skipNegative,
    ],
  ]);
  const time = clock(firstHour - 1);
  const readings = feed(time);
  const model = swap(time, readings, terms);
  for (const [side, person] of sides.entries()) {
    await chain.call(person, token, 'mint', [person, terms.margin]);
    await chain.call(person, token, 'approve', [contract.address, terms.margin]);
    assert.ok((await chain.call(person, contract, 'join')).ok);
    model.join(side);
  }

  for (let i = 0; i < terms.hourCount; i++) {
    const hour = firstHour + i;
    time.t = (hour + 1) * HOUR;
    chain.now = time.t;
    for (const reporter of [0, 1])
      for (const [series, value] of [
        [PRICE, priceAt(first + i)],
        [METER, windAt(first + i)],
      ]) {
        readings.report(reporter, series, hour, value);
        const sent = await chain.call(reporters[reporter], feedContract, 'report', [series, hour, value]);
        assert.ok(sent.ok);
      }
    assert.ok(model.settle().ok);
    assert.ok((await chain.call(at(9), contract, 'settle')).ok);
  }
  const { held, status } = model.state;
  assert.equal(await chain.view(contract, 'held', [0]), held[0]);
  assert.ok(held[0] > terms.margin);
  assert.equal(status, 'Done');
});
