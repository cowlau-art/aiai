// The strongest check here: every contract is compiled and run on a real Ethereum virtual machine, next to the
// JavaScript simulator. Random people do random things at random times. Both must agree on every success, every
// refusal and its reason, and every balance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, build, restate, seconds, simulate, solidity } from '../src/index.js';
import { at, compileAll, startChain, testContract } from './chain.js';
import { randomDeal, rng } from './random.js';

const RICH = 10n ** 40n;
const ETHER = 10n ** 18n;
const DEPLOYER = at(98);
const CUSTOMER = at(50); // sends money to splits
const tokens = compileAll({ 'Tokens.sol': testContract('Tokens.sol') });

function compileDeal(deal) {
  const contracts = Object.values(compileAll({ 'deal.sol': solidity(deal) }));
  return contracts.find(({ size }) => size > 0); // the other one is the token's interface
}

// Deploys a deal, and gives the payer and the customer plenty of money.
async function deployDeal(deal, tokenName = 'Token') {
  const chain = await startChain(472_222);
  const isEth = deal.asset === 'eth';
  const { payer, payee, approver, shares } = deal;
  const names = shares ? shares.map(({ to }) => to) : [...new Set([payer, payee, approver].filter(Boolean))];
  const addressOf = Object.fromEntries([...names, 'Stranger'].map((name, i) => [name, at(i + 1)]));
  const token = isEth ? null : await chain.deploy(at(99), tokens[tokenName]);

  const args = shares ? [shares.map(({ to }) => addressOf[to])] : [addressOf[payer], addressOf[payee]];
  if (approver && approver !== payer) args.push(addressOf[approver]);
  if (token) args.push(token.address);
  const contract = await chain.deploy(DEPLOYER, compileDeal(deal), args);

  const rich = [CUSTOMER, ...(payer ? [addressOf[payer]] : [])];
  for (const person of rich) {
    if (isEth) await chain.setEther(person, RICH);
    else {
      await chain.call(person, token, 'mint', [person, RICH]);
      await chain.call(person, token, 'approve', [contract.address, RICH]);
    }
  }
  const balanceOf = address => (isEth ? chain.etherOf(address) : chain.view(token, 'balanceOf', [address]));
  return { chain, contract, addressOf, token, balanceOf };
}

const lengthOf = ({ refundAfter, over, every, count }) => {
  if (refundAfter || over) return seconds(refundAfter || over);
  return every ? seconds(every) * count : 0;
};

async function playDeal(deal, dice, steps, tokenName) {
  const { chain, contract, addressOf, token, balanceOf } = await deployDeal(deal, tokenName);
  const sim = simulate(deal);
  const log = [restate(deal)];
  const people = Object.keys(addressOf);
  const length = lengthOf(deal);

  // Money arriving at a split, or somebody collecting. Either way, both sides do it and give their results.
  const playSplit = async () => {
    if (dice.chance(0.4)) {
      const amount = BigInt(dice.int(0, 1e6)) * dice.pick([1n, 999983n]);
      return {
        name: `deposit ${amount}`,
        expected: sim.deposit(amount),
        actual: token
          ? await chain.call(CUSTOMER, token, 'transfer', [contract.address, amount])
          : await chain.raw(CUSTOMER, contract.address, '0x', amount),
      };
    }
    const share = dice.int(0, deal.shares.length);
    return {
      name: `release ${share}`,
      expected: sim.release(share),
      actual: await chain.call(at(77), contract, 'release', [share]),
    };
  };
  const { payer, payee, approver } = deal;
  const usualPerson = { fund: payer, refund: payer, cancel: payer, approve: approver, claim: payee };
  const FIRST_MOVES = ['fund', 'fund', 'claim', 'approve'];
  const MOVES = ['fund', 'approve', 'approve', 'approve', 'refund', 'claim', 'claim', 'cancel'];
  const playMove = async isFirst => {
    const anyone = dice.chance(0.7) ? null : dice.pick(people);
    const fn = dice.pick(isFirst ? FIRST_MOVES : MOVES);
    if (!sim[fn]) return null;
    const who = anyone || usualPerson[fn];
    const args = fn === 'approve' ? [dice.int(0, deal.milestones.length)] : [];
    const expected = sim[fn](who, ...args);
    const value = fn === 'fund' && !token && expected.ok ? sim.total : 0n;
    const actual = await chain.call(addressOf[who], contract, fn, args, value);
    return { name: `${who} ${fn} ${args}`, expected, actual };
  };

  for (let i = 0; i < steps; i++) {
    // Jump by part of the deal's length, give or take a second, to land on both sides of its deadlines.
    const jump = length ? Math.floor(length * dice.pick([0, 0, 0.05, 0.2, 0.5, 1])) + dice.pick([0, 0, 1, -1]) : 5;
    if (jump > 0) {
      chain.now += jump;
      sim.wait(jump);
    }
    const move = deal.kind === 'split' ? await playSplit() : await playMove(i === 0);
    if (!move) continue;
    const { name, expected, actual } = move;
    const { state } = sim;
    log.push(`t=${state.now} ${name} -> ${expected.ok ? 'ok ' + expected.amount : expected.why}`);
    const history = log.join('\n');
    assert.equal(actual.ok, expected.ok, `${history}\nEVM said: ${actual.why || 'ok'}`);
    if (!expected.ok) assert.equal(actual.why, expected.why, history);
    assert.equal(await balanceOf(contract.address), state.held, history);
    if (sim.earned) assert.equal(await chain.view(contract, 'earned'), sim.earned(), history);
    for (const [person, address] of Object.entries(addressOf))
      if (person !== payer) assert.equal(await balanceOf(address), state.paid[person] || 0n, `${person}\n${history}`);
    if (payer && state.fundedAt !== null)
      assert.equal(await balanceOf(addressOf[payer]), RICH - sim.total + state.back, history);
  }
}

const GAMES = Number(process.env.GAMES || 120);
const SEED = Number(process.env.SEED || 11);
test(`${GAMES} random deals: contract and simulator agree on every step`, async () => {
  const dice = rng(SEED);
  const seen = new Set();
  for (let i = 0; i < GAMES; i++) {
    const deal = randomDeal(dice);
    seen.add(`${deal.kind} in ${deal.asset}`);
    await playDeal(deal, dice, 25, dice.pick(['Token', 'Quiet']));
  }
  assert.equal(seen.size, 8, 'every kind of deal in both currencies');
});

// Deploys a deal written in words, with a shortcut for calling it by name.
async function open(text, tokenName) {
  const world = await deployDeal(build(text).deal, tokenName);
  const { chain, contract, addressOf } = world;
  return { ...world, act: (who, fn, args, value) => chain.call(addressOf[who], contract, fn, args, value) };
}

test('the refund date is exact to the second', async () => {
  const { chain, act } = await open('Pay Ana 1 ETH when done. Refund after 30 days');
  await act('You', 'fund', [], ETHER);
  chain.now += 30 * DAY - 1;
  assert.equal((await act('You', 'refund')).why, 'too early');
  chain.now += 1;
  assert.equal((await act('You', 'approve', [0])).why, 'too late');
  assert.ok((await act('You', 'refund')).ok);
});

test('funding needs the exact amount', async () => {
  const { act } = await open('Pay Ana 1 ETH when done. Refund after 30 days');
  for (const value of [0n, ETHER - 1n, ETHER + 1n])
    assert.equal((await act('You', 'fund', [], value)).why, 'wrong amount');
});

test('a token that says no is treated as a failed payment', async () => {
  const { chain, contract, act } = await open('Pay Ana $5 when done. Refund after 30 days', 'Liar');
  assert.ok((await act('You', 'fund')).ok);
  assert.equal((await act('You', 'approve', [0])).why, 'transfer failed');
  assert.equal(await chain.view(contract, 'released', [0]), false);
});

test('a payee that calls back in while being paid gets nothing extra', async () => {
  for (const text of ['Pay Ana 1 ETH every day 5 times', 'Vest 9 ETH to Ana over 9 days']) {
    const { deal } = build(text);
    const chain = await startChain(472_222);
    const thiefOwner = at(60);
    const thief = await chain.deploy(thiefOwner, tokens.Thief);
    const payer = at(1);
    await chain.setEther(payer, 10n ** 30n);
    const contract = await chain.deploy(DEPLOYER, compileDeal(deal), [payer, thief.address]);
    assert.ok((await chain.call(payer, contract, 'fund', [], simulate(deal).total)).ok);
    await chain.call(thiefOwner, thief, 'aim', [contract.address, contract.iface.encodeFunctionData('claim', [])]);
    chain.now += 2 * DAY;
    assert.ok((await chain.call(thiefOwner, thief, 'go')).ok);
    assert.equal(await chain.view(thief, 'tries'), 1n);
    assert.equal(await chain.etherOf(thief.address), 2n * ETHER);
  }
});

test('a cliff opens on the exact second, and vesting ends with every cent paid', async () => {
  const world = await open('Vest $1,000 to Ana over 3 years with a 1 year cliff');
  const { chain, contract, addressOf, balanceOf, act } = world;
  assert.ok((await act('You', 'fund')).ok);
  chain.now += 365 * DAY - 1;
  assert.equal((await act('Ana', 'claim')).why, 'nothing due');
  chain.now += 1;
  assert.equal(await chain.view(contract, 'earned'), 333_333_333n);
  assert.ok((await act('Ana', 'claim')).ok);
  chain.now += 2 * 365 * DAY;
  assert.ok((await act('Ana', 'claim')).ok);
  assert.equal(await balanceOf(addressOf.Ana), 1_000_000_000n);
  assert.equal(await balanceOf(contract.address), 0n);
});
