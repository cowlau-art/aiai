// ChainlinkFeed and PowerIndexFeed, on an Ethereum virtual machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AbiCoder, ZeroAddress, concat, id } from 'ethers';
import { DAY, HOUR, agree, chainlinkFeed, clock, feed, quorum } from '../energy/model.js';
import { at, compileAll, energySources, startChain } from './chain.js';
import { rng } from './random.js';

const GAMES = Number(process.env.GAMES || 40);
const SEED = Number(process.env.SEED || 11);
const START = 490000; // the hour every test begins
const DOLLAR = 1_000_000n;
const [PRICE, METER] = [1, 2]; // the feed's series
const FORWARDER = at(1);
const US = at(2);
const THEM = at(3);
const REPORTERS = [at(4), at(5), at(6)];
const ANYONE = at(9);

const contracts = compileAll({
  ...energySources(),
  // Answers the same question as github.com/wollbo/powerindex, with none of its code.
  'FakePowerIndex.sol': `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract FakePowerIndex {
  struct Commitment { bytes32 hash; int256 value; address reporter; uint64 reportedAt; }
  mapping(bytes32 => Commitment) saved;
  function set(bytes32 index, bytes32 area, uint32 date, int256 value) external {
    saved[keccak256(abi.encode(index, area, date))] = Commitment(0, value, msg.sender, 1);
  }
  function commitments(bytes32 index, bytes32 area, uint32 date) external view returns (bytes32, int256, address, uint64) {
    Commitment memory c = saved[keccak256(abi.encode(index, area, date))];
    return (c.hash, c.value, c.reporter, c.reportedAt);
  }
}`,
});

// The workflow's id, its name, its owner, and whatever Chainlink adds after that.
const metadataFrom = (owner, extra = '0x0001') => concat([id('workflow'), '0x' + 'ab'.repeat(10), owner, extra]);
const encodeReport = (firstHour, askedAt, prices) =>
  AbiCoder.defaultAbiCoder().encode(['uint256', 'uint64', 'int256[]'], [firstHour, askedAt, prices]);

// The contract beside its model. Without an owner, it takes reports from any workflow.
async function startWorld({ hasOwner = true, wait = 7 * DAY, lowest = -500n * DOLLAR, highest = 5000n * DOLLAR } = {}) {
  const chain = await startChain(START);
  const time = clock(START);
  const meterContract = await chain.deploy(ANYONE, contracts.Feed, [REPORTERS]);
  const meterModel = feed(time);
  const contract = await chain.deploy(ANYONE, contracts.ChainlinkFeed, [
    FORWARDER,
    hasOwner ? US : ZeroAddress,
    PRICE,
    meterContract.address,
    wait,
    lowest,
    highest,
  ]);
  const model = chainlinkFeed(time, meterModel, {
    owner: hasOwner ? 'us' : null,
    series: PRICE,
    wait,
    lowest,
    highest,
  });
  const log = [];
  const same = (name, expected, actual) => {
    log.push(`${name}: ${expected.ok ? 'ok' : expected.why}`);
    assert.equal(actual.ok, expected.ok, `${log.join('\n')}\nEVM: ${actual.why}`);
    if (!expected.ok) assert.equal(actual.why, expected.why, log.join('\n'));
  };
  return {
    chain,
    time,
    contract,
    meterContract,
    meterModel,
    wait(secs) {
      chain.now += secs;
      time.t += secs;
    },
    async report(firstHour, askedAt, prices, { from = 'forwarder', owner = 'us' } = {}) {
      const actual = await chain.call(from === 'forwarder' ? FORWARDER : at(77), contract, 'onReport', [
        metadataFrom(owner === 'us' ? US : THEM),
        encodeReport(firstHour, askedAt, prices),
      ]);
      same(`report ${firstHour} ${askedAt} ${prices}`, model.onReport(from, owner, firstHour, askedAt, prices), actual);
    },
    async read(series, hour) {
      const expected = model.read(series, hour);
      const actual = await chain.call(ANYONE, contract, 'read', [series, hour]);
      same(`read ${series} ${hour}`, expected, actual);
      if (expected.ok) {
        const [value] = contract.iface.decodeFunctionResult('read', actual.returned);
        assert.equal(value, expected.value, log.join('\n'));
      }
      return expected;
    },
    // Reports a meter reading to the other feed.
    async reportMeter(hour, value) {
      for (const reporter of [0, 1]) {
        await chain.call(REPORTERS[reporter], meterContract, 'report', [METER, hour, value]);
        meterModel.report(reporter, METER, hour, value);
      }
    },
  };
}

test(`${GAMES} random histories: the contract and the model agree`, async () => {
  const dice = rng(SEED);
  const randomPrice = () => {
    if (dice.chance(0.02)) return 5001n * DOLLAR; // over the limit
    return BigInt(dice.pick([45, 45, 45, -20, dice.int(-500, 5000)])) * DOLLAR;
  };
  for (let game = 0; game < GAMES; game++) {
    const world = await startWorld({ wait: dice.pick([0, 2 * HOUR, DAY]), hasOwner: dice.pick([true, true, false]) });
    for (let turn = 0; turn < 30; turn++) {
      if (dice.chance(0.5)) {
        const askedAt = world.time.t - dice.pick([0, 0, 60, 9000]);
        const prices = Array.from({ length: dice.int(0, 5) }, randomPrice);
        await world.report(START + dice.int(-3, 3), askedAt, prices, {
          from: dice.chance(0.95) ? 'forwarder' : 'someone',
          owner: dice.chance(0.93) ? 'us' : 'them',
        });
      } else if (dice.chance(0.4)) world.wait(dice.pick([60, HOUR, 2 * HOUR, 40000]));
      else await world.read(dice.chance(0.9) ? PRICE : METER, START + dice.int(-3, 7));
    }
  }
});

test('a correction inside the window counts, and one after it doesn’t', async () => {
  const world = await startWorld();
  await world.report(START, START * HOUR, [450n * DOLLAR]);
  assert.equal((await world.read(PRICE, START)).why, 'not final');
  world.wait(2 * DAY);
  await world.report(START, world.time.t, [45n * DOLLAR]);
  world.wait(HOUR + 5 * DAY - 1);
  assert.equal((await world.read(PRICE, START)).ok, false);
  world.wait(1);
  assert.equal((await world.read(PRICE, START)).value, 45n * DOLLAR);
  await world.report(START, world.time.t, [99n * DOLLAR]);
  assert.equal((await world.read(PRICE, START)).value, 45n * DOLLAR);
});

test('an old report can’t undo a correction', async () => {
  const world = await startWorld();
  await world.report(START, START * HOUR + 50, [45n * DOLLAR]);
  await world.report(START, START * HOUR + 10, [450n * DOLLAR]);
  await world.report(START, START * HOUR + 50, [451n * DOLLAR]);
  world.wait(9 * DAY);
  assert.equal((await world.read(PRICE, START)).value, 45n * DOLLAR);
});

test('limits are inclusive, and one bad price refuses the whole report', async () => {
  const world = await startWorld();
  await world.report(START, 1, [-500n * DOLLAR, 5000n * DOLLAR]);
  await world.report(START + 5, 1, [45n * DOLLAR, 5000n * DOLLAR + 1n]);
  await world.report(START + 5, 1, [-500n * DOLLAR - 1n]);
  world.wait(30 * DAY);
  assert.equal((await world.read(PRICE, START + 5)).ok, false);
  assert.equal((await world.read(PRICE, START + 1)).value, 5000n * DOLLAR);
});

test('short or stranger metadata is refused, and the simulator’s empty metadata works only without an owner', async () => {
  const body = encodeReport(START, 1, [1n]);
  const send = async ({ chain, contract }, metadata) => {
    const result = await chain.call(FORWARDER, contract, 'onReport', [metadata, body]);
    return result.ok ? 'ok' : result.why;
  };
  const exact = metadataFrom(US, '0x');
  const owned = await startWorld();
  assert.equal(await send(owned, '0x'), 'not our workflow');
  assert.equal(await send(owned, exact.slice(0, -2)), 'not our workflow');
  assert.equal(await send(owned, exact), 'ok');
  const unowned = await startWorld({ hasOwner: false });
  assert.equal(await send(unowned, '0x'), 'ok');
});

test('meters still come from the other feed', async () => {
  const world = await startWorld();
  world.wait(2 * HOUR);
  await world.reportMeter(START, 90n);
  assert.equal((await world.read(METER, START)).value, 90n);
});

test('the forwarder can tell this contract takes reports', async () => {
  const { chain, contract } = await startWorld();
  const ERC165 = '0x01ffc9a7';
  const receiver = id('onReport(bytes,bytes)').slice(0, 10);
  for (const [interfaceId, isSupported] of [
    [ERC165, true],
    [receiver, true],
    ['0xffffffff', false],
  ])
    assert.equal(await chain.view(contract, 'supportsInterface', [interfaceId]), isSupported);
});

test('nine days of prices fit in one report', async () => {
  const { chain, contract } = await startWorld();
  const gasToSend = async askedAt => {
    const report = encodeReport(START, askedAt, Array(224).fill(45n * DOLLAR));
    const result = await chain.call(FORWARDER, contract, 'onReport', [metadataFrom(US), report]);
    assert.ok(result.ok, result.why);
    return chain.gas;
  };
  const first = await gasToSend(1);
  const repeat = await gasToSend(2);
  console.log(`# gas for 224 hours: first ${first}, repeat ${repeat}`);
  assert.ok(first < 8_000_000n);
});

test('a network of seven needs five to match', () => {
  assert.deepEqual([4, 7, 10, 13].map(quorum), [3, 5, 7, 9]);
  const resultWith = liars => agree([...Array(7 - liars).fill(45n), ...Array(liars).fill(300n)]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(resultWith), [45n, 45n, 45n, null, null, 300n, 300n, 300n]);
});

const hourOf = (...date) => Date.UTC(...date) / 1000 / HOUR;

test('PowerIndex: every hour lands on the right Nordic day, through every clock change', async () => {
  const chain = await startChain(START);
  const contract = await chain.deploy(ANYONE, contracts.PowerIndexFeed, [at(8), ['SE3'], at(7)]);
  const stockholm = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }); // 2026-03-28
  const check = async hour => {
    const date = new Date(hour * HOUR * 1000);
    const expected = Number(stockholm.format(date).replaceAll('-', ''));
    assert.equal(Number(await chain.view(contract, 'deliveryDate', [hour])), expected, date.toISOString());
  };
  const dice = rng(SEED);
  for (let i = 0; i < 1500; i++) await check(dice.int(hourOf(2020, 0, 1), hourOf(2160, 0, 1)));
  const [MARCH, OCTOBER] = [2, 9];
  for (let year = 2024; year < 2036; year++)
    for (const month of [MARCH, OCTOBER]) {
      const lastSunday = 31 - new Date(Date.UTC(year, month, 31)).getUTCDay();
      for (let i = -30; i < 30; i++) await check(hourOf(year, month, lastSunday) + i);
    }
});

test('PowerIndex: reads a day’s price for its area, and passes on everything else', async () => {
  const world = await startWorld();
  const { chain, meterContract } = world;
  const powerIndex = await chain.deploy(ANYONE, contracts.FakePowerIndex);
  const contract = await chain.deploy(ANYONE, contracts.PowerIndexFeed, [
    powerIndex.address,
    ['SE3', 'FI'],
    meterContract.address,
  ]);
  const noon = hourOf(2026, 2, 28, 12);
  const [stockholm, finland] = ['SE3', 'FI'].map(area => BigInt(id(area)));
  assert.equal(await chain.view(contract, 'areaSeries', ['SE3']), stockholm);
  await chain.call(ANYONE, powerIndex, 'set', [id('NORDPOOL_DAYAHEAD_VWAP_V1'), id('SE3'), 20260328, 30439341n]);
  assert.equal(await chain.view(contract, 'read', [stockholm, noon]), 30439341n);
  for (const [series, hour] of [
    [stockholm, noon + 24],
    [finland, noon],
  ])
    assert.equal((await chain.call(ANYONE, contract, 'read', [series, hour])).why, 'not final');
  world.wait(2 * HOUR);
  await world.reportMeter(START, 7n);
  assert.equal(await chain.view(contract, 'read', [METER, START]), 7n);
});
