// Random power agreements: random clauses, random numbers, random behavior. Each deal is written out in English, read back,
// turned into its own contract, compiled, and played beside the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CLAUSES, agreement, decisions, needsJudge, parse, restate, solidity } from '../energy/agreement.js';
import { DAY, HOUR, clock } from '../energy/model.js';
import { at, compileAll, startChain, testContract } from './chain.js';
import { randomAgreement, rng } from './random.js';

const GAMES = Number(process.env.GAMES || 30);
const SEED = Number(process.env.SEED || 5);
const START = 490000; // the hour every test begins
const FIRST = START + 2; // the first hour of every deal
const RICH = 10n ** 30n;
const DOLLAR = 1_000_000n;
const DEPLOYER = at(99);
const ANYONE = at(9);
// The feed's numbers for the market price and the farm's meter.
const PRICE = 1;
const METER = 2;
const { Token } = compileAll({ 'Tokens.sol': testContract('Tokens.sol') });
const { SettableFeed } = compileAll({
  'SettableFeed.sol': `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract SettableFeed {
  mapping(uint256 => mapping(uint256 => int256)) values;
  mapping(uint256 => mapping(uint256 => bool)) known;
  function set(uint256 series, uint256 hour, int256 value) external {
    values[series][hour] = value;
    known[series][hour] = true;
  }
  function read(uint256 series, uint256 hour) external view returns (int256) {
    require(known[series][hour], "not final");
    return values[series][hour];
  }
}`,
});
const PLAIN =
  'Buy 100 MW of wind for 12 months. The price is fixed at $40. Each side leaves $500,000, and tops up within 3 days if it falls below $250,000.';
const FULL =
  'Buy 100 MW of wind for 12 months. The price stays between $30 and $50. Nobody pays when the market price is below $0. The farm never pays more than $100 per MWh. Only the first 250 MWh each hour count. The farm promises 60,000 MWh a month, or pays $20 for each MWh short, up to $500,000 in total. Storms don’t count if the judge agrees. Either side can dispute a bill for 10 days, and the judge decides. If a price is missing for 5 days, that hour doesn’t count. Either side can leave with 30 days’ notice and a $200,000 fee. Each side leaves $500,000, and tops up within 3 days if it falls below $250,000.';

test('2,000 random agreements survive being written out and read back', () => {
  const dice = rng(SEED);
  const inOrder = deal => JSON.stringify(CLAUSES.map(({ id }) => deal[id] ?? null));
  for (let i = 0; i < 2000; i++) {
    const deal = randomAgreement(dice);
    const back = parse(restate(deal));
    assert.ok(back.ok, restate(deal) + JSON.stringify(back.issues));
    assert.equal(inOrder(back.deal), inOrder(deal));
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
  for (const [original, change] of [
    ['12 months', '13 months'],
    ['100 MW', '0 MW'],
    ['$250,000', '$600,000'],
    ['3 days', '0 days'],
  ])
    assert.equal(parse(PLAIN.replace(original, change)).ok, false, change);
  assert.deepEqual(
    parse('Buy 100 MW of wind for 12 months.').issues.map(({ level }) => level),
    ['question', 'question'],
  );
  assert.equal(parse(FULL.replace(/’/g, "'")).ok, true);
});
test('each clause adds code, and every subset compiles without warnings', () => {
  const full = parse(FULL).deal;
  const dice = rng(3);
  const optional = ['stop', 'cap', 'most', 'promise', 'storm', 'dispute', 'missing', 'exit'];
  const plainDecisions = decisions(solidity(parse(PLAIN).deal).code);
  for (const id of optional) {
    const deal = { ...parse(PLAIN).deal, [id]: full[id] };
    const { code, lines } = solidity(deal);
    compileAll({ 'deal.sol': code });
    assert.ok(decisions(code) > plainDecisions, id);
    assert.ok(lines.some(({ clause }) => clause === id));
  }
  for (let i = 0; i < 12; i++) {
    const deal = { ...full };
    for (const id of optional) if (dice.chance(0.5)) delete deal[id];
    compileAll({ 'deal.sol': solidity(deal).code });
  }
  const { code } = solidity(full);
  const size = compileAll({ 'deal.sol': code }).PowerAgreement.size;
  console.log(
    `# simple: ${solidity(parse(PLAIN).deal).code.split('\n').length} lines, ${plainDecisions} decisions. All clauses: ${code.split('\n').length} lines, ${decisions(code)} decisions, ${size} bytes`,
  );
  assert.ok(size < 24576);
});

// A deployed agreement beside its model. Every move goes to both, and they have to agree.
async function startWorld(deal, billHours) {
  const chain = await startChain(START);
  const time = clock(START);
  const sides = [at(100), at(101)];
  const judge = at(102);
  const token = await chain.deploy(DEPLOYER, Token);
  const feedContract = await chain.deploy(DEPLOYER, SettableFeed);
  const readings = new Map();
  const keyOf = (series, hour) => `${series}:${hour}`;
  const feed = {
    read(series, hour) {
      const value = readings.get(keyOf(series, hour));
      return value === undefined ? { ok: false, why: 'not final' } : { ok: true, value };
    },
  };
  const { PowerAgreement } = compileAll({ 'deal.sol': solidity(deal, { billHours }).code });
  const contract = await chain.deploy(DEPLOYER, PowerAgreement, [
    token.address,
    feedContract.address,
    ...sides,
    ...(needsJudge(deal) ? [judge] : []),
    FIRST,
  ]);
  const model = agreement(time, feed, deal, FIRST, { billHours });
  for (const side of sides) {
    await chain.call(side, token, 'mint', [side, RICH]);
    await chain.call(side, token, 'approve', [contract.address, RICH]);
  }
  return {
    chain,
    time,
    contract,
    model,
    token,
    sides,
    judge,
    log: [restate(deal)],
    wait(secs) {
      chain.now += secs;
      time.t += secs;
    },
    async set(series, hour, value) {
      readings.set(keyOf(series, hour), value);
      await chain.call(ANYONE, feedContract, 'set', [series, hour, value]);
    },
    async same(name, expected, actual) {
      this.log.push(`${name}: ${expected.ok ? 'ok' : expected.why}`);
      assert.equal(actual.ok, expected.ok, `${this.log.join('\n')}\nEVM: ${actual.why || 'ok'}`);
      if (!expected.ok) assert.equal(actual.why, expected.why, this.log.join('\n'));
      return expected;
    },
    async check() {
      const { state } = model;
      const compare = async (fn, value, args) =>
        assert.equal(await chain.view(contract, fn, args), value, `${fn}\n${this.log.join('\n')}`);
      await compare('status', BigInt(['Waiting', 'Live', 'Over'].indexOf(state.status)));
      await compare('nextHour', BigInt(state.nextHour));
      await compare('endHour', BigInt(state.endHour));
      await compare('running', state.running);
      await compare('paidBills', BigInt(state.paidBills));
      await compare('unpaid', state.unpaid);
      for (const side of [0, 1]) {
        await compare('held', state.held[side], [side]);
        await compare('calledAt', BigInt(state.calledAt[side]), [side]);
      }
      if (state.bills.length) await compare('bills', state.bills.at(-1).toBuyer, [state.bills.length - 1]);
      assert.equal(state.held[0] + state.held[1], state.cash);
      assert.equal(await chain.view(token, 'balanceOf', [contract.address]), state.cash);
    },
  };
}

async function playTurn(deal, world, dice, { act, step }) {
  const { state } = world.model;
  const anySide = () => dice.int(0, 2); // 2 is a stranger
  const money = () => BigInt(dice.int(0, 900000)) * 10000n;
  const calledSide = state.calledAt.findIndex(Boolean);
  if (state.status === 'Live' && calledSide >= 0 && dice.chance(0.3)) {
    world.wait(dice.pick([HOUR, deal.margin.days * DAY]));
    return act('endForNoTopUp', 1 - calledSide);
  }
  const roll = dice.next();
  if (roll < 0.22) return letTimePass(world, dice);
  if (roll < 0.55) return step('run');
  if (roll < 0.7) return step('pay');
  if (roll < 0.74) return act('topUp', anySide(), money());
  if (roll < 0.83) return act('endForNoTopUp', calledSide >= 0 ? 1 - calledSide : anySide());
  if (roll < 0.87) return act('withdraw', anySide());
  if (roll < 0.92 && deal.dispute) {
    await act('dispute', anySide());
    if (dice.chance(0.7)) await act('rule', dice.pick(['judge', 'judge', 0]), dice.int(0, 4), money() - money());
    return;
  }
  if (roll < 0.97 && deal.storm) {
    const from = state.nextHour + dice.int(-1, 2);
    await act('claimStorm', dice.pick([1, 1, 0]), from, from + dice.int(0, 6));
    if (dice.chance(0.8)) await act('answerStorm', dice.pick(['judge', 'judge', 1]), dice.chance(0.6));
    return;
  }
  if (deal.exit) await act('leave', anySide());
}
// Moves the clock, and publishes prices and meter readings for most of the hours that went by.
async function letTimePass(world, dice) {
  const from = world.time.hour;
  world.wait(HOUR * dice.pick([1, 1, 1, 24]));
  for (let hour = from; hour < Math.min(world.time.hour, START + 100); hour++) {
    if (dice.chance(0.93)) await world.set(PRICE, hour, BigInt(dice.int(-60, 250)) * DOLLAR + BigInt(dice.int(0, 999)));
    if (dice.chance(0.97)) await world.set(METER, hour, BigInt(dice.int(-1, 60000)));
  }
}

test(`${GAMES} random agreements: the contract and the model agree on every move, and no money appears or disappears`, async () => {
  const dice = rng(SEED);
  const seen = new Set();
  let ended = 0;
  for (let game = 0; game < GAMES; game++) {
    const deal = randomAgreement(dice);
    const world = await startWorld(deal, dice.pick([4, 9, 24]));
    const { chain, contract, model, sides, judge } = world;
    const { state } = model;
    const note = (fn, result) => seen.add(fn + (result.ok ? '' : ': ' + result.why));
    const act = async (fn, who, ...args) => {
      const from = who === 'judge' ? judge : sides[who] || at(77);
      const actual = await chain.call(from, contract, fn, args);
      note(fn, await world.same(`${fn} ${who} ${args}`, model[fn](who, ...args), actual));
    };
    // The two that anyone can call. The model runs one hour at a time.
    const step = async fn => {
      const expected = fn === 'run' ? model.hour() : model.pay();
      const actual = await chain.call(at(77), contract, fn, fn === 'run' ? [1] : []);
      note(fn, await world.same(fn, expected, actual));
    };
    const joiners = dice.pick([
      [0, 1],
      [1, 0],
      [0, 1, 1],
      [2, 0, 1],
      [0, 0, 1],
    ]);
    for (const side of joiners) await act('join', side);
    world.wait(2 * HOUR);
    for (let turn = 0; turn < 90; turn++) {
      await playTurn(deal, world, dice, { act, step });
      await world.check();
    }
    if (state.status !== 'Over') continue;
    ended++;
    world.wait(9 * DAY);
    for (const [i, bill] of state.bills.entries()) if (bill.disputed) await act('rule', 'judge', i, 5n);
    while (state.paidBills < state.bills.length) await step('pay');
    for (const side of [0, 1]) await act('withdraw', side);
    await world.check();
    assert.equal(state.cash, 0n);
  }
  if (GAMES >= 30 && !process.env.SEED)
    for (const move of ['endForNoTopUp', 'endForNoTopUp: too early', 'leave', 'rule', 'answerStorm', 'withdraw'])
      assert.ok(seen.has(move), 'never reached: ' + move);
  console.log(`# ${ended} of ${GAMES} ran to the end. Seen: ${[...seen].sort().join(', ')}`);
});

// ---- exact edges, on deals written in words
async function open(text, billHours) {
  const { deal, issues } = parse(text);
  assert.deepEqual(issues, []);
  const world = await startWorld(deal, billHours);
  const { chain, contract, model, sides, judge } = world;
  return {
    ...world,
    state: model.state,
    // Each of these plays a move on both sides, and returns the reason if it was refused.
    async act(who, fn, ...args) {
      const actual = await chain.call(who === 'judge' ? judge : sides[who], contract, fn, args);
      const result = await world.same(`${who} ${fn}`, model[fn](who, ...args), actual);
      return result.ok ? 'ok' : result.why;
    },
    async run() {
      const result = await world.same('run', model.hour(), await chain.call(ANYONE, contract, 'run', [1]));
      return result.ok ? 'ok' : result.why;
    },
    async pay() {
      const result = await world.same('pay', model.pay(), await chain.call(ANYONE, contract, 'pay'));
      return result.ok ? 'ok' : result.why;
    },
    async publish(from, to, price, kwh) {
      for (let hour = from; hour < to; hour++) {
        await world.set(PRICE, hour, price);
        await world.set(METER, hour, kwh);
      }
    },
  };
}
test('a whole month runs in one block', async () => {
  const world = await open(FULL, 720);
  const { chain, contract } = world;
  for (const side of [0, 1]) await world.act(side, 'join');
  world.wait(800 * HOUR);
  await world.publish(FIRST, FIRST + 720, 45n * DOLLAR, 90000n);
  const result = await chain.call(ANYONE, contract, 'run', [720]);
  assert.ok(result.ok, result.why);
  console.log(`# gas for 720 hours: ${chain.gas}`);
  assert.ok(chain.gas < 30_000_000n);
});

test('edges: exact boundaries for topping up, disputing, damages and leaving', async () => {
  const world = await open(
    'Buy 1 MW of wind for 4 months. The price is fixed at $40. The farm promises 10 MWh a month, or pays $20 for each MWh short, up to $30 in total. Either side can dispute a bill for 1 day, and the judge decides. Either side can leave with 1 day’s notice and a $5 fee. Each side leaves $100, and tops up within 1 day if it falls below $60.',
    40,
  );
  const { state } = world;
  const runMonth = async () => {
    for (let i = 0; i < 40; i++) assert.equal(await world.run(), 'ok');
  };
  for (const side of [0, 1]) await world.act(side, 'join');
  await world.publish(FIRST, FIRST + 40, 20n * DOLLAR, 50n);
  await world.publish(FIRST + 40, FIRST + 80, 20n * DOLLAR, 0n);
  world.wait(42 * HOUR);
  await runMonth();
  // 2 MWh at $20 below, then 8 MWh short is $160, held to $30.
  assert.equal(state.bills[0].toBuyer, -40n * DOLLAR + 30n * DOLLAR);
  world.wait(DAY - 1);
  assert.equal(await world.pay(), 'can still be disputed');
  world.wait(1);
  assert.equal(await world.act(0, 'dispute'), 'too late');
  assert.equal(await world.pay(), 'ok');
  assert.deepEqual(state.held, [90n * DOLLAR, 110n * DOLLAR]);
  await world.check();
  await world.act(1, 'withdraw');
  await world.act(0, 'withdraw');
  world.wait(40 * HOUR);
  await runMonth();
  assert.equal(state.bills[1].toBuyer, 0n); // the $30 is used up
  await world.check();
  await world.act(1, 'leave');
  assert.equal(state.endHour, world.time.hour + 24);
  await world.check();
});

test('edges: exactly the minimum is enough, and one second early is too early', async () => {
  for (const [mwh, isCalled] of [
    [2n, false],
    [3n, true],
  ]) {
    const world = await open(
      'Buy 1 MW of wind for 2 months. The price is fixed at $40. Each side leaves $100, and tops up within 1 day if it falls below $60.',
      1,
    );
    const { state } = world;
    for (const side of [0, 1]) await world.act(side, 'join');
    await world.publish(FIRST, FIRST + 1, 20n * DOLLAR, mwh * 1000n);
    world.wait(3 * HOUR);
    await world.run();
    await world.pay();
    await world.check();
    assert.equal(!!state.calledAt[0], isCalled);
    if (!isCalled) continue;
    world.wait(DAY - 1);
    assert.equal(await world.act(1, 'endForNoTopUp'), 'too early');
    world.wait(1);
    assert.equal(await world.act(1, 'endForNoTopUp'), 'ok');
    await world.check();
    assert.equal(state.held[0], 0n);
  }
});

test('edges: a price exactly at the limit still counts, and one millionth below doesn’t', async () => {
  const world = await open(
    'Buy 1 MW of wind for 1 month. The price is fixed at $40. Nobody pays when the market price is below $20. Each side leaves $100, and tops up within 1 day if it falls below $1.',
    3,
  );
  for (const side of [0, 1]) await world.act(side, 'join');
  world.wait(4 * HOUR);
  await world.publish(FIRST, FIRST + 1, 20n * DOLLAR, 1000n);
  await world.publish(FIRST + 1, FIRST + 2, 20n * DOLLAR - 1n, 1000n);
  for (let i = 0; i < 2; i++) {
    await world.run();
    assert.equal(world.state.running, -20n * DOLLAR);
    await world.check();
  }
});

// A plain deal with one more clause, joined by both sides.
async function openWith(clause, billHours) {
  const world = await open(
    `Buy 1 MW of wind for 4 months. The price is fixed at $40. ${clause} Each side leaves $100, and tops up within 1 day if it falls below $1.`,
    billHours,
  );
  for (const side of [0, 1]) await world.act(side, 'join');
  return world;
}

test('edges: a judge who never answers about a storm', async () => {
  const world = await openWith('Storms don’t count if the judge agrees.', 24);
  await world.publish(FIRST, FIRST + 1, 20n * DOLLAR, 1000n);
  world.wait(2 * HOUR);
  await world.act(1, 'claimStorm', FIRST, FIRST + 2);
  world.wait(10 * DAY - 1);
  assert.equal(await world.run(), 'waiting for the judge');
  world.wait(1);
  assert.equal(await world.run(), 'ok');
  assert.equal(world.state.running, -20n * DOLLAR);
  await world.check();
});

test('edges: a price that never comes', async () => {
  const world = await openWith('If a price is missing for 1 day, that hour doesn’t count.', 24);
  world.wait(3 * HOUR + DAY - 1);
  assert.equal(await world.run(), 'waiting for data');
  world.wait(1);
  assert.equal(await world.run(), 'ok');
  await world.check();
});

test('edges: whoever leaves pays the fee', async () => {
  for (const [side, toBuyer] of [
    [0, -5n * DOLLAR],
    [1, 5n * DOLLAR],
  ]) {
    const world = await openWith('Either side can leave with 1 day’s notice and a $5 fee.', 40);
    await world.publish(FIRST, FIRST + 28, 40n * DOLLAR, 0n);
    world.wait(2 * HOUR);
    await world.act(side, 'leave');
    world.wait(26 * HOUR);
    for (let i = 0; i < 24; i++) await world.run();
    assert.equal(world.state.status, 'Over');
    assert.equal(world.state.bills[0].toBuyer, toBuyer);
    await world.check();
  }
});

test('edges: a bill can’t be disputed again after the judge rules', async () => {
  const world = await openWith('Either side can dispute a bill for 1 day, and the judge decides.', 4);
  await world.publish(FIRST, FIRST + 4, 20n * DOLLAR, 1000n);
  world.wait(6 * HOUR);
  for (let i = 0; i < 4; i++) await world.run();
  await world.act(0, 'dispute');
  await world.act('judge', 'rule', 0, 3n * DOLLAR);
  assert.equal(await world.act(1, 'dispute'), 'already disputed');
  assert.equal(await world.pay(), 'ok');
  await world.check();
});
