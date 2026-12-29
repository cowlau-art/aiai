// The energy contracts, run on a real Ethereum virtual machine beside the JavaScript in energy/model.js.
// Random people do random things. Both must agree on every success, every refusal and its reason, and every balance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, auction, certificates, clock, feed, findPrice, flex, sums, swap } from '../energy/model.js';
import { at, compileAll, energySources, startChain, testContract } from './chain.js';
import { rng } from './random.js';

const contracts = compileAll(energySources());
const { Token } = compileAll({ 'Tokens.sol': testContract('Tokens.sol') });
const GAMES = Number(process.env.GAMES || 40);
const SEED = Number(process.env.SEED || 7);
const START = 490000;
const RICH = 10n ** 30n;
const DOLLAR = 1_000_000n;
const DEPLOYER = at(99);
const ANYONE = at(9);
const STRANGER = at(77);
const REPORTERS = [at(1), at(2), at(3)];

// The chain and the model's clock, moving together, with a token and a feed on each. Everything that happens goes to both,
// and they have to agree.
async function startWorld(people) {
  const chain = await startChain(START);
  const time = clock(START);
  const token = await chain.deploy(DEPLOYER, Token);
  const feedContract = await chain.deploy(DEPLOYER, contracts.Feed, [REPORTERS]);
  const feedModel = feed(time);
  const log = [];
  const world = {
    chain,
    time,
    token,
    feedContract,
    feedModel,
    log,
    wait(secs) {
      chain.now += secs;
      time.t += secs;
    },
    // Gives everyone plenty of dollars, and lets the contract take them.
    async fund(contract) {
      for (const person of people) {
        await chain.call(person, token, 'mint', [person, RICH]);
        await chain.call(person, token, 'approve', [contract.address, RICH]);
      }
    },
    async same(name, expected, actual) {
      log.push(`${name} -> ${expected.ok ? 'ok' : expected.why}`);
      assert.equal(actual.ok, expected.ok, `${log.join('\n')}\nEVM said: ${actual.why || 'ok'}`);
      if (!expected.ok) assert.equal(actual.why, expected.why, log.join('\n'));
      return expected;
    },
    async report(reporter, series, hour, value) {
      return world.same(
        `report ${reporter} ${BigInt(series) % 10000n} ${hour} ${value}`,
        feedModel.report(reporter, series, hour, value),
        await chain.call(REPORTERS[reporter] || STRANGER, feedContract, 'report', [series, hour, value]),
      );
    },
    async reportTwice(series, hour, value) {
      for (const reporter of [0, 1]) await world.report(reporter, series, hour, value);
    },
    async checkCash(contract, amount) {
      assert.equal(await chain.view(token, 'balanceOf', [contract.address]), amount, log.join('\n'));
    },
  };
  return world;
}
const testRandom = (name, play) =>
  test(`${GAMES} random ${name}`, async () => {
    const dice = rng(SEED);
    for (let i = 0; i < GAMES; i++) await play(dice);
  });

testRandom('sets of reports: the feed matches the model', async dice => {
  const world = await startWorld([]);
  for (let i = 0; i < 14; i++) {
    const series = dice.int(1, 2);
    const hour = START - dice.int(-1, 2);
    if (dice.chance(0.7))
      await world.report(dice.int(0, 3), series, hour, BigInt(dice.pick([5, 5, 5, -40, 900, dice.int(-99, 99)])));
    const expected = world.feedModel.read(series, hour);
    const actual = await world.chain.call(ANYONE, world.feedContract, 'read', [series, hour]);
    await world.same('read', expected, actual);
    if (expected.ok)
      assert.equal(world.feedContract.iface.decodeFunctionResult('read', actual.returned)[0], expected.value);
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
  for (const order of orders)
    for (let liar = 0; liar < 3; liar++)
      for (const lie of [-(10n ** 30n), 0n, 10n ** 30n]) {
        const model = feed(clock(START));
        let first = null;
        for (const reporter of order) {
          model.report(reporter, 1, START - 1, reporter === liar ? lie : 45n);
          const reading = model.read(1, START - 1);
          if (reading.ok) {
            first ??= reading.value;
            assert.equal(reading.value, first);
          }
        }
        assert.equal(first, 45n);
      }
});

testRandom('auctions: contract and model agree, nothing is stranded', async dice => {
  const traderCount = dice.int(2, 14);
  const traders = Array.from({ length: traderCount }, (_, i) => at(100 + i));
  const world = await startWorld(traders);
  const hour = START + 1;
  const bond = BigInt(dice.pick([0, 20, 137])) * DOLLAR;
  const contract = await world.chain.deploy(DEPLOYER, contracts.PowerAuction, [
    world.token.address,
    world.feedContract.address,
    hour,
    bond,
  ]);
  const model = auction(world.time, world.feedModel, hour, bond);
  await world.fund(contract);
  const both = async (fn, from, ...args) => {
    const expected = fn === 'order' || fn === 'withdraw' ? model[fn](from, ...args) : model[fn](...args);
    return world.same(`${fn} ${args}`, expected, await world.chain.call(from, contract, fn, args));
  };
  for (const trader of [...traders, traders[0]]) {
    const order = [
      dice.chance(0.5),
      BigInt(dice.int(0, 9)) * dice.pick([1n, 10n]) * DOLLAR + BigInt(dice.int(0, 1)),
      BigInt(dice.int(0, 60)),
    ];
    await both('order', trader, ...order);
  }
  assert.equal((await both('clear', ANYONE, 0n)).why, 'still open');
  world.wait(HOUR);
  assert.equal((await both('order', ANYONE, true, 1n, 1n)).why, 'closed');
  const { state } = model;
  const price = findPrice(state.orders);
  for (const tried of [price + 1n, price - 1n, price + 7n * DOLLAR, price, price])
    if (tried >= 0n) await both('clear', ANYONE, tried);
  assert.ok(state.cleared && state.price === price);
  for (const side of [true, false]) {
    const orders = state.orders.filter(order => order.buy === side);
    const filled = orders.reduce((sum, order) => sum + order.filled, 0n);
    assert.equal(filled, state.volume);
  }
  for (const { buy, limit, filled } of state.orders)
    if (filled > 0n) assert.ok(buy ? limit >= price : limit <= price, 'nobody trades past their limit');
  await both('settle', ANYONE); // refused if anyone sold, because no meter has reported yet
  world.wait(HOUR);
  if (!state.settled) {
    for (const { who, buy, mwh } of state.orders) {
      if (buy) continue;
      const percent = BigInt(dice.pick([0, 50, 100, 100, 100, 120, -5]));
      await world.reportTwice(who, hour, (mwh * 1000n * percent) / 100n + BigInt(dice.int(0, 3)));
    }
    await both('settle', ANYONE);
  }
  const dollarsOf = trader => world.chain.view(world.token, 'balanceOf', [trader]);
  for (const trader of traders) {
    const before = await dollarsOf(trader);
    const paid = await both('withdraw', trader);
    if (paid.ok) assert.equal((await dollarsOf(trader)) - before, paid.amount);
  }
  assert.equal(state.cash, 0n);
  await world.checkCash(contract, 0n);
});

test('only one price ever passes, and it trades the most power possible', () => {
  const dice = rng(SEED + 1);
  for (let game = 0; game < 400; game++) {
    const orders = Array.from({ length: dice.int(1, 12) }, (_, i) => ({
      who: i,
      buy: dice.chance(0.5),
      limit: BigInt(dice.int(0, 12)),
      mwh: BigInt(dice.int(1, 9)),
    }));
    const volumeAt = price => {
      const { demand, supply } = sums(orders, price);
      return demand < supply ? demand : supply;
    };
    const everyPrice = Array.from({ length: 15 }, (_, i) => BigInt(i));
    const passing = everyPrice.filter(price => {
      const { above, demand, below, supply } = sums(orders, price);
      return above <= supply && (demand > below || price === 0n);
    });
    assert.deepEqual(passing, [findPrice(orders)]);
    assert.equal(
      volumeAt(passing[0]),
      everyPrice.map(volumeAt).reduce((a, b) => (a > b ? a : b)),
    );
  }
});

testRandom('swaps: contract and model agree, no money appears or disappears', async dice => {
  const sides = [at(100), at(101)];
  const people = [...sides, STRANGER];
  const world = await startWorld(people);
  const hourCount = dice.int(1, 30);
  const margin = BigInt(dice.int(50, 4000)) * DOLLAR;
  const terms = {
    strike: BigInt(dice.int(-20, 90)) * DOLLAR,
    firstHour: START + 2,
    hourCount,
    margin,
    minimum: (margin * BigInt(dice.int(10, 100))) / 100n,
    cure: dice.pick([0, 3600, 7200]),
    skipNegative: dice.chance(0.5),
    priceSeries: 1,
    meterSeries: 2,
  };
  const contract = await world.chain.deploy(DEPLOYER, contracts.PowerSwap, [
    world.token.address,
    [
      ...sides,
      world.feedContract.address,
      1,
      2,
      terms.strike,
      terms.firstHour,
      hourCount,
      margin,
      terms.minimum,
      terms.cure,
      terms.skipNegative,
    ],
  ]);
  const model = swap(world.time, world.feedModel, terms);
  await world.fund(contract);
  // `who` is a side, 2 for a stranger, or null for the functions that anyone can call.
  const both = async (fn, who, ...args) => {
    const expected = who === null ? model[fn](...args) : model[fn](who, ...args);
    const from = who === null ? ANYONE : people[who];
    return world.same(`${fn} ${who} ${args}`, expected, await world.chain.call(from, contract, fn, args));
  };
  await both('withdraw', 0);
  await both('settle', null);
  for (const side of dice.pick([[0, 1], [1, 0], [1, 1, 0], [2, 0, 1], [0]])) await both('join', side);
  world.wait(2 * HOUR);
  const { state } = model;
  for (let turn = 0; turn < 60; turn++) {
    const roll = dice.next();
    if (roll < 0.3) {
      const hour = world.time.hour;
      world.wait(HOUR);
      if (hour < terms.firstHour + hourCount) {
        await world.reportTwice(1, hour, BigInt(dice.int(-60, 250)) * DOLLAR + BigInt(dice.int(0, 999)));
        if (dice.chance(0.95)) await world.reportTwice(2, hour, BigInt(dice.int(-1, 30000)));
      }
    } else if (roll < 0.7) await both('settle', null);
    else if (roll < 0.8) await both('topUp', dice.int(0, 2), BigInt(dice.int(0, 2000)) * DOLLAR);
    else if (roll < 0.9) await both('terminate', dice.int(0, 2));
    else await both('withdraw', dice.int(0, 2));
    assert.equal(state.held[0] + state.held[1], state.cash);
    await world.checkCash(contract, state.cash);
    for (const side of [0, 1]) {
      assert.equal(await world.chain.view(contract, 'held', [side]), state.held[side], world.log.join('\n'));
      assert.equal(await world.chain.view(contract, 'calledAt', [side]), BigInt(state.calledAt[side]));
    }
    assert.equal(
      await world.chain.view(contract, 'status'),
      BigInt(['Waiting', 'Live', 'Done', 'Defaulted'].indexOf(state.status)),
    );
    assert.equal(await world.chain.view(contract, 'shortfall'), state.shortfall);
  }
});

testRandom('certificate histories: contract and model agree, nothing is counted twice', async dice => {
  const REGISTRAR = at(50);
  const people = [at(100), at(101), at(102)];
  const [ana, ben, cara] = people;
  const world = await startWorld([]);
  const contract = await world.chain.deploy(DEPLOYER, contracts.HourlyCertificates, [
    world.feedContract.address,
    REGISTRAR,
  ]);
  const model = certificates(world.feedModel);
  // The model knows the registrar by name. issue() doesn't care who calls it.
  const both = async (fn, from, ...args) => {
    const name = from === REGISTRAR ? 'registrar' : from;
    const expected = fn === 'issue' ? model.issue(...args) : model[fn](name, ...args);
    return world.same(`${fn} ${args}`, expected, await world.chain.call(from, contract, fn, args));
  };
  await both('addPlant', REGISTRAR, ana, 11);
  await both('addPlant', REGISTRAR, ben, 12);
  assert.equal((await both('addPlant', REGISTRAR, ben, 11)).why, 'meter taken');
  assert.equal((await both('addPlant', ana, ana, 13)).why, 'only registrar');
  await both('addUser', REGISTRAR, ben, 21);
  await both('addUser', REGISTRAR, cara, 22);
  assert.equal((await both('addUser', REGISTRAR, cara, 23)).why, 'already added');
  assert.equal((await both('addUser', REGISTRAR, cara, 21)).why, 'meter taken');
  const made = {}; // kWh from both plants, by hour
  const hours = [START - 1, START - 2, START - 3];
  for (const hour of hours)
    for (const meter of [11, 12, 21, 22]) {
      const kwh = BigInt(dice.int(-1, 60));
      if (dice.chance(0.9)) {
        await world.reportTwice(meter, hour, kwh);
        const isPlant = meter < 20;
        if (isPlant && kwh > 0n) made[hour] = (made[hour] || 0n) + kwh;
      }
    }
  for (let i = 0; i < 40; i++) {
    const hour = dice.pick(hours);
    const person = dice.pick(people);
    const kwh = BigInt(dice.int(0, 30));
    if (dice.chance(0.35)) await both('issue', ANYONE, dice.int(0, 2), hour);
    else if (dice.chance(0.4)) await both('send', person, dice.pick(people), hour, kwh);
    else await both('use', person, hour, kwh);
  }
  for (const hour of hours) {
    let sum = 0n;
    for (const person of people) {
      sum += model.balance(hour, person) + model.matched(person, hour);
      assert.equal(await world.chain.view(contract, 'balance', [hour, person]), model.balance(hour, person));
      assert.equal(await world.chain.view(contract, 'matched', [person, hour]), model.matched(person, hour));
    }
    assert.ok(sum <= (made[hour] || 0n));
  }
  const expected = model.score(ben, START - 3, 3);
  const actual = await world.chain.call(ANYONE, contract, 'score', [ben, START - 3, 3]);
  await world.same('score', expected, actual);
  if (expected.ok) assert.equal(contract.iface.decodeFunctionResult('score', actual.returned)[0], expected.value);
});

testRandom('flexibility agreements: contract and model agree, deposits always cover what’s owed', async dice => {
  const sides = [at(100), at(101)];
  const people = [...sides, STRANGER];
  const world = await startWorld(people);
  const terms = {
    kw: BigInt(dice.int(1, 20000)),
    rate: BigInt(dice.int(0, 900)) * DOLLAR + 1n,
    penalty: BigInt(dice.int(0, 900)) * DOLLAR,
    maxHours: dice.int(1, 5),
    notice: dice.pick([0, 3600]),
    lastHour: START + 90,
    meterSeries: 5,
  };
  const contract = await world.chain.deploy(DEPLOYER, contracts.FlexContract, [
    world.token.address,
    [
      ...sides,
      world.feedContract.address,
      5,
      terms.kw,
      terms.rate,
      terms.penalty,
      terms.maxHours,
      terms.notice,
      terms.lastHour,
    ],
  ]);
  const model = flex(world.time, world.feedModel, terms);
  await world.fund(contract);
  // `who` is a side, 2 for a stranger, or null for the functions that anyone can call.
  const both = async (fn, who, ...args) => {
    const expected = who === null ? model[fn](...args) : model[fn](who, ...args);
    const from = who === null ? ANYONE : people[who];
    return world.same(`${fn} ${who} ${args}`, expected, await world.chain.call(from, contract, fn, args));
  };
  const usual = dice.int(10, 30000); // kWh in the hours that can be called
  const historyDays = dice.pick([12, 12, 12, 8]); // ten are needed
  for (let day = 1; day <= historyDays; day++)
    for (const hour of [2, 3, 4]) await world.reportTwice(5, START + hour - day * 24, BigInt(usual + dice.int(-9, 9)));
  await both('call', 0, START + 3);
  for (const who of [2, 0, 1, 1]) await both('join', who);
  for (let day = 0; day < 4; day++) {
    for (let call = 0; call < 3; call++) await both('call', dice.pick([0, 0, 0, 1]), START + day * 24 + dice.int(1, 4));
    for (let i = 0; i < 24; i++) {
      const hour = world.time.hour;
      world.wait(HOUR);
      if ([2, 3, 4].includes((hour - START) % 24)) {
        const used = Math.max(0, usual - dice.pick([0, 0, 1000, 9000, 30000]));
        await world.reportTwice(5, hour, BigInt(used));
      }
    }
    for (const hour of [1, 2, 3, 4]) if (dice.chance(0.8)) await both('settle', null, START + day * 24 + hour);
    if (dice.chance(0.4)) await both('withdraw', dice.int(0, 2));
    if (dice.chance(0.3)) await both('finish', null);
  }
  const { state } = model;
  for (const hour of state.called) if (!state.settled.has(hour)) await both('settle', null, hour);
  await both('finish', null);
  for (const side of [0, 1]) await both('withdraw', side);
  assert.equal(state.cash, state.budget + state.deposit + state.credit[0] + state.credit[1]);
  assert.ok(state.budget >= 0n && state.deposit >= 0n);
  await world.checkCash(contract, state.cash);
});

test('a full auction clears and settles inside one block', async () => {
  const traders = Array.from({ length: 64 }, (_, i) => at(100 + i));
  const world = await startWorld(traders);
  const contract = await world.chain.deploy(DEPLOYER, contracts.PowerAuction, [
    world.token.address,
    world.feedContract.address,
    START + 1,
    20n * DOLLAR,
  ]);
  await world.fund(contract);
  const orders = [];
  for (const [i, who] of traders.entries()) {
    const order = { who, buy: i % 2 === 0, limit: BigInt(20 + i) * DOLLAR, mwh: 10n };
    orders.push(order);
    assert.ok((await world.chain.call(who, contract, 'order', [order.buy, order.limit, order.mwh])).ok);
  }
  assert.equal((await world.chain.call(ANYONE, contract, 'order', [true, 1n, 1n])).why, 'full');
  world.wait(2 * HOUR);
  assert.ok((await world.chain.call(ANYONE, contract, 'clear', [findPrice(orders)])).ok);
  const clearGas = world.chain.gas;
  for (const who of traders) await world.reportTwice(who, START + 1, 10000n);
  assert.ok((await world.chain.call(ANYONE, contract, 'settle')).ok);
  console.log(`# gas for 64 orders: clear ${clearGas}, settle ${world.chain.gas}`);
  assert.ok(clearGas < 10_000_000n && world.chain.gas < 10_000_000n);
});

// ---- Each of these pins an edge that random play rarely lands on. They were added after planting bugs in the contracts
// and seeing which ones got through.

// Deploys a contract for these people, and returns a way to call it that gives back "ok" or the reason for a refusal.
async function open(people, contractName, args) {
  const world = await startWorld(people);
  const { chain, token, feedContract } = world;
  const contract = await chain.deploy(DEPLOYER, contracts[contractName], args(token.address, feedContract.address));
  if (people.length) await world.fund(contract);
  return {
    ...world,
    contract,
    async act(from, fn, ...fnArgs) {
      const result = await chain.call(from, contract, fn, fnArgs);
      return result.ok ? 'ok' : result.why;
    },
    view: (fn, ...fnArgs) => chain.view(contract, fn, fnArgs),
  };
}

test('edges: the middle of three different reports, whichever arrives where', async () => {
  const world = await startWorld([]);
  const SERIES = 9;
  const final = hour => world.chain.view(world.feedContract, 'read', [SERIES, hour]);
  let hour = START - 1; // each case gets an hour of its own
  for (const values of [
    [1, 2, 3],
    [1, 3, 2],
    [2, 1, 3],
    [2, 3, 1],
    [3, 1, 2],
    [3, 2, 1],
    [-5, -9, 0],
  ]) {
    for (const [reporter, value] of values.entries()) await world.report(reporter, SERIES, hour, BigInt(value));
    const [, middle] = [...values].sort((a, b) => a - b);
    assert.equal(await final(hour), BigInt(middle));
    hour--;
  }
  for (const pair of [
    [0, 1],
    [1, 2],
    [0, 2],
  ]) {
    for (const reporter of pair) await world.report(reporter, SERIES, hour, -7n);
    assert.equal(await final(hour), -7n);
    hour--;
  }
});

test('edges: nobody can withdraw twice', async () => {
  const [buyer, seller] = [at(100), at(101)];
  const bond = 10n * DOLLAR;
  const world = await open([buyer, seller], 'PowerAuction', (token, feed) => [token, feed, START + 1, bond]);
  await world.act(buyer, 'order', true, 50n * DOLLAR, 5n);
  await world.act(seller, 'order', false, 30n * DOLLAR, 5n);
  world.wait(HOUR);
  assert.equal(await world.act(buyer, 'clear', 50n * DOLLAR), 'price too high');
  assert.equal(await world.act(buyer, 'clear', 30n * DOLLAR), 'ok');
  assert.equal(await world.act(buyer, 'withdraw'), 'ok');
  assert.equal(await world.act(buyer, 'withdraw'), 'nothing due');
  await world.checkCash(world.contract, 200n * DOLLAR);
});

test('edges: margin calls start below the minimum, not at it, and end on the exact second', async () => {
  const [buyer, farm] = [at(100), at(101)];
  const [PRICE, METER] = [1, 2];
  const strike = 50n * DOLLAR;
  const margin = 100n * DOLLAR;
  const minimum = 60n * DOLLAR;
  const timeToAnswer = 2 * HOUR;
  const world = await open([buyer, farm], 'PowerSwap', (token, feed) => [
    token,
    [buyer, farm, feed, PRICE, METER, strike, START + 1, 9, margin, minimum, timeToAnswer, false],
  ]);
  for (const side of [buyer, farm]) assert.equal(await world.act(side, 'join'), 'ok');
  world.wait(HOUR);
  const runHour = async price => {
    const { hour } = world.time;
    world.wait(HOUR);
    await world.reportTwice(PRICE, hour, price);
    await world.reportTwice(METER, hour, 1000n);
    assert.equal(await world.act(ANYONE, 'settle'), 'ok');
  };
  await runHour(10n * DOLLAR);
  assert.equal(await world.view('held', 0), minimum);
  assert.equal(await world.view('calledAt', 0), 0n);
  await runHour(49n * DOLLAR);
  assert.notEqual(await world.view('calledAt', 0), 0n);
  world.wait(timeToAnswer - 1);
  assert.equal(await world.act(farm, 'terminate'), 'too early');
  world.wait(1);
  assert.equal(await world.act(farm, 'terminate'), 'ok');
  assert.equal(await world.view('held', 0), 0n);
});

test('edges: certificates can cover exactly what was used, and no more', async () => {
  const [REGISTRAR, user] = [at(50), at(100)];
  const [PLANT_METER, SITE_METER] = [1, 2];
  const hour = START - 1;
  const world = await open([], 'HourlyCertificates', (_token, feed) => [feed, REGISTRAR]);
  await world.act(REGISTRAR, 'addPlant', user, PLANT_METER);
  await world.act(REGISTRAR, 'addUser', user, SITE_METER);
  await world.reportTwice(PLANT_METER, hour, 80n);
  await world.reportTwice(SITE_METER, hour, 50n);
  await world.act(user, 'issue', 0, hour);
  assert.equal(await world.act(user, 'use', hour, 51n), 'more than you used');
  assert.equal(await world.act(user, 'use', hour, 50n), 'ok');
  assert.equal(await world.view('score', user, hour, 1), 10000n);
  assert.equal(await world.act(user, 'use', hour - 1, 1n), 'not enough');
});

test('edges: the grid has to give full notice', async () => {
  const [grid, site] = [at(100), at(101)];
  const notice = 2 * HOUR;
  const world = await open([grid, site], 'FlexContract', (token, feed) => [
    token,
    [grid, site, feed, 5, 10n, DOLLAR, DOLLAR, 3, notice, START + 90],
  ]);
  for (const side of [grid, site]) await world.act(side, 'join');
  assert.equal(await world.act(grid, 'call', START + 1), 'not enough notice');
  assert.equal(await world.act(grid, 'call', START + 2), 'ok');
  world.wait(1);
  assert.equal(await world.act(grid, 'call', START + 2), 'not enough notice');
});
