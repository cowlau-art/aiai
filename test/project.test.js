// Deals with votes, late penalties, holdbacks and judges. Random ones are written out, read back, compiled and played
// beside the simulator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AbiCoder } from 'ethers';
import { DAY, build, parse, restate, seconds, simulate, solidity } from '../src/index.js';
import { strangers, swapped } from '../src/guard.js';
import { trace } from '../src/trace.js';
import { at, compileAll, startChain, testContract } from './chain.js';
import { randomDeal, randomProject, rng, sortedJson } from './random.js';

const GAMES = Number(process.env.GAMES || 40);
const SEED = Number(process.env.SEED || 3);
const RICH = 10n ** 30n;
const DOLLAR = 10n ** 6n;
const DEPLOYER = at(99);
const FORWARDER = at(900);
const WORKFLOW_OWNER = at(901);
const METADATA = '0x' + '11'.repeat(42) + WORKFLOW_OWNER.slice(2);
const { Token } = compileAll({ 'Tokens.sol': testContract('Tokens.sol') });
const BIG =
  'Ben pays Ana $20,000 when the foundation passes inspection, then $30,000 when the roof is on. Refund Ben after 180 days. 2 of Cara, Dev and Elena approve. Each payment loses 5% for every week after 60 days, up to 20%. Hold back 10% of each payment for 30 days. Kim settles arguments.';

test('2,000 random projects survive being written out and read back', () => {
  const dice = rng(SEED);
  for (let i = 0; i < 2000; i++) {
    const deal = randomProject(dice);
    const text = restate(deal);
    const back = parse(text);
    assert.ok(back.ok, text + JSON.stringify(back.issues));
    assert.equal(sortedJson(back.deal), sortedJson(deal));
  }
});

test('clauses that don’t make sense are refused', () => {
  assert.ok(build(BIG).ok);
  for (const [original, change] of [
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
    assert.equal(build(BIG.replace(original, change)).ok, false, change);
  const { issues } = parse('Pay Ana $500 when it is done. Kim settles arguments.');
  assert.ok(issues.some(({ level }) => level === 'question'));
});

// A deployed project beside its simulator. Every move goes to both, and they have to agree.
async function startWorld(deal) {
  const { payer, payee, approver, votes, judge } = deal;
  const chain = await startChain(1000);
  const sim = simulate(deal);
  const { state } = sim;
  const log = [restate(deal)];
  const history = () => log.join('\n');
  const addresses = {};
  const addressOf = name =>
    (addresses[name] ??= name === 'Chainlink' ? FORWARDER : at(100 + Object.keys(addresses).length));

  const token = await chain.deploy(DEPLOYER, Token);
  const args = [addressOf(payer), addressOf(payee)];
  if (votes) args.push(votes.who.map(addressOf));
  else if (approver !== payer) args.push(addressOf(approver));
  if (judge) args.push(addressOf(judge));
  args.push(token.address);
  if (sim.onReport) args.push(FORWARDER, WORKFLOW_OWNER);
  const { Project } = compileAll({ 'project.sol': solidity(deal) });
  const contract = await chain.deploy(DEPLOYER, Project, args);
  await chain.call(addressOf(payer), token, 'mint', [addressOf(payer), RICH]);
  await chain.call(addressOf(payer), token, 'approve', [contract.address, RICH]);

  const compare = (name, expected, actual) => {
    log.push(`${name}: ${expected.ok ? 'ok' : expected.why}`);
    assert.equal(actual.ok, expected.ok, `${history()}\nEVM: ${actual.why || 'ok'}`);
    if (!expected.ok) assert.equal(actual.why, expected.why, history());
    return expected;
  };
  // In the simulator these two don't take a person, because anyone can call them.
  const FOR_ANYONE = ['releaseHeld', 'unfreeze'];
  return {
    sim,
    state,
    chain,
    contract,
    wait(secs) {
      chain.now += secs;
      sim.wait(secs);
    },
    async act(who, fn, ...fnArgs) {
      const expected = FOR_ANYONE.includes(fn) ? sim[fn](...fnArgs) : sim[fn](who, ...fnArgs);
      const actual = await chain.call(addressOf(who), contract, fn, fnArgs);
      return compare(`${who} ${fn} ${fnArgs}`, expected, actual);
    },
    async report(what, value, { from = 'Chainlink', metadata = METADATA } = {}) {
      const expected = metadata === METADATA ? sim.onReport(from, what, value) : { ok: false, why: 'not our workflow' };
      const body = AbiCoder.defaultAbiCoder().encode(['uint256', 'int256'], [what, value]);
      const actual = await chain.call(addressOf(from), contract, 'onReport', [metadata, body]);
      return compare(`${from} reports ${what} ${value}`, expected, actual);
    },
    // Every dollar is either waiting on the deal or owed to someone.
    async check() {
      assert.equal(await chain.view(contract, 'left'), state.left, history());
      let sum = state.left;
      for (const [name, address] of Object.entries(addresses)) {
        const owed = state.owed[name] || 0n;
        sum += owed;
        assert.equal(await chain.view(contract, 'owed', [address]), owed, `${name}\n${history()}`);
      }
      assert.equal(sum, state.held);
      assert.equal(await chain.view(token, 'balanceOf', [contract.address]), state.held);
    },
  };
}

// Returns a random move as [who, function, ...arguments], or null to skip this turn.
function randomMove(deal, { sim, state, wait }, dice, people) {
  const anyone = dice.pick(people);
  const step = dice.int(0, deal.milestones.length); // one past the end, now and then
  const roll = dice.next();
  if (roll < 0.2) {
    const secs = dice.pick([1, 3600, DAY, DAY, 3 * DAY, seconds(deal.refundAfter)]);
    wait(secs * (dice.chance(0.9) ? 1 : 2));
    return null;
  }
  if (roll < 0.55) return [dice.chance(0.85) ? dice.pick(sim.voters) : anyone, 'approve', step];
  if (roll < 0.65) return [anyone, 'refund'];
  if (roll < 0.75) return [anyone, 'withdraw'];
  if (roll < 0.85 && deal.hold) return [anyone, 'releaseHeld', step];
  if (!deal.judge) return null;
  const judging = dice.next();
  if (judging < 0.3) return [anyone, 'freeze'];
  if (judging < 0.7) {
    const toPayee = (state.left * BigInt(dice.int(0, 11))) / 10n; // sometimes more than there is
    return [dice.chance(0.6) ? deal.judge : anyone, 'rule', toPayee];
  }
  if (dice.chance(0.3)) wait(30 * DAY);
  return [anyone, 'unfreeze'];
}

test(`${GAMES} random projects: the contract and the simulator agree, and no money appears or disappears`, async () => {
  const dice = rng(SEED);
  const seen = new Set();
  const note = (fn, result) => seen.add(fn + (result.ok ? '' : ': ' + result.why));
  for (let game = 0; game < GAMES; game++) {
    const deal = { ...randomProject(dice), asset: 'usd' };
    const world = await startWorld(deal);
    const { sim, state } = world;
    const { payer, payee, judge } = deal;
    const people = [...new Set([payer, payee, ...sim.voters, judge, 'Nobody'].filter(Boolean))];
    const act = async ([who, fn, ...args]) => note(fn, await world.act(who, fn, ...args));
    if (dice.chance(0.9)) await act([payer, 'fund']);
    await act([payer, 'fund']);
    for (let turn = 0; turn < 45; turn++) {
      if (sim.onReport && dice.chance(0.2)) {
        const what = dice.pick([4, 4, 3, 3, 2]);
        const value = what === 3 ? dice.int(-500, 5000) : Math.max(-1, state.extraDays + dice.int(-1, 3));
        const from = dice.chance(0.95) ? 'Chainlink' : dice.pick(people);
        note('onReport', await world.report(what, value, { from }));
      } else {
        const move = randomMove(deal, world, dice, people);
        if (move) await act(move);
      }
      await world.check();
    }
  }
  console.log('# ' + [...seen].sort().join(', '));
});

test('edges: penalties step on the second, votes count once, and the last vote pays', async () => {
  const world = await startWorld(build(BIG).deal);
  const { sim, state, chain, contract } = world;
  await world.act('Ben', 'fund');
  world.wait(60 * DAY);
  const checkPenalty = async percent => {
    assert.equal(sim.penalty(), percent);
    assert.equal(await chain.view(contract, 'penalty'), BigInt(percent));
  };
  await checkPenalty(0);
  for (const [secs, percent] of [
    [1, 500],
    [7 * DAY - 1, 500],
    [1, 1000],
    [14 * DAY, 2000],
    [30 * DAY, 2000],
  ]) {
    world.wait(secs);
    await checkPenalty(percent);
  }
  assert.equal((await world.act('Cara', 'approve', 0)).vote, 1);
  assert.equal((await world.act('Cara', 'approve', 0)).why, 'already voted');
  assert.equal((await world.act('Ben', 'approve', 0)).why, 'only approver');
  await world.act('Dev', 'approve', 0);
  assert.equal(state.owed.Ben, 4000n * DOLLAR);
  assert.equal(state.owed.Ana, 14400n * DOLLAR);
  assert.equal(state.heldPart[0], 1600n * DOLLAR);
  assert.equal((await world.act('Elena', 'approve', 0)).why, 'already released');
  world.wait(30 * DAY - 1);
  assert.equal((await world.act('Ana', 'releaseHeld', 0)).why, 'too early');
  world.wait(1);
  await world.act('Ana', 'releaseHeld', 0);
  assert.equal(state.owed.Ana, 16000n * DOLLAR);
  await world.act('Ana', 'freeze');
  assert.equal((await world.act('Dev', 'approve', 1)).why, 'frozen');
  await world.act('Kim', 'rule', 10000n * DOLLAR);
  assert.equal(state.owed.Ana, 26000n * DOLLAR);
  assert.equal(state.owed.Ben, 24000n * DOLLAR);
  assert.equal(state.left, 0n);
  for (const name of ['Ana', 'Ben']) await world.act(name, 'withdraw');
  assert.equal(state.held, 0n);
  await world.check();
});

test('ETH versions compile without warnings too', () => {
  const dice = rng(9);
  for (let i = 0; i < 15; i++) compileAll({ 'project.sol': solidity({ ...randomProject(dice), asset: 'eth' }) });
});

test('edges: each side can only argue once, and a judge can award everything', async () => {
  const world = await startWorld(build(BIG).deal);
  const { state } = world;
  await world.act('Ben', 'fund');
  await world.act('Ben', 'freeze');
  world.wait(30 * DAY - 1);
  assert.equal((await world.act('Zed', 'unfreeze')).why, 'too early');
  world.wait(1);
  await world.act('Zed', 'unfreeze');
  assert.equal((await world.act('Ben', 'freeze')).why, 'one argument each');
  await world.act('Ana', 'freeze');
  assert.equal((await world.act('Kim', 'rule', state.left + 1n)).why, 'more than is left');
  assert.ok((await world.act('Kim', 'rule', state.left)).ok);
  assert.equal(state.owed.Ana, 50000n * DOLLAR);
  await world.check();
});

test('the line-by-line picture points at the line that refused', () => {
  const dice = rng(4);
  const seen = new Set();
  for (let game = 0; game < 400; game++) {
    const deal = game % 2 ? randomProject(dice) : randomDeal(dice);
    const { payer, payee, approver, judge } = deal;
    const code = solidity(deal);
    const codeLines = code.split('\n');
    const sim = simulate(deal);
    const lastStep = (deal.milestones?.length || 1) - 1;
    const moves = {
      fund: () => sim.fund(dice.pick([payer, 'Zed'])),
      approve: () =>
        sim.approve(
          dice.pick([...(sim.voters || [approver]), 'Zed']),
          dice.int(0, lastStep + (dice.chance(0.9) ? 0 : 1)),
        ),
      refund: () => sim.refund(payer),
      claim: () => sim.claim(payee),
      cancel: () => sim.cancel(payer),
      release: () => sim.release(0),
      withdraw: () => sim.withdraw(dice.pick([payer, payee])),
      freeze: () => sim.freeze(payer),
      rule: () => sim.rule(judge, 0n),
      unfreeze: () => sim.unfreeze(),
      releaseHeld: () => sim.releaseHeld(0),
    };
    // Twice through, so there's something to refuse the second time.
    for (const [fn, play] of [...Object.entries(moves), ...Object.entries(moves)]) {
      if (!sim[fn] || !code.includes(`function ${fn}(`)) continue;
      if (dice.chance(0.2)) sim.wait(dice.int(1, 5) * DAY);
      const result = play();
      const rows = trace(code, fn, result);
      const refusals = rows.filter(row => row.state === 'no');
      assert.equal(refusals.length, result.ok ? 0 : 1, `${fn} ${result.why}\n${restate(deal)}`);
      if (!result.ok) assert.ok(rows.at(-1) === refusals[0] || rows.at(-1).state === 'skipped');
      for (const row of rows) {
        assert.equal(codeLines[row.line - 1].trim(), row.code);
        if (row.why) assert.notEqual(row.text, row.why, row.why);
      }
      seen.add(`${fn} ${result.ok ? 'ok' : 'refused'}`);
    }
  }
  assert.ok(seen.size > 18, [...seen].join());
});

test('you’re warned if the AI puts you in someone else’s deal', () => {
  assert.equal(swapped('Ben pays me $5 when done.', 'ben is paying ana 5 bucks when done'), true);
  assert.equal(swapped('Ben pays Ana $5 when done.', 'ben is paying ana 5 bucks'), false);
  assert.equal(swapped('The client pays me $5 when done.', 'my client owes 5 when done'), false);
  assert.equal(swapped('I pay Ana $5.', 'im paying ana 5'), false);
});

test('edges: weather moves the dates, and a price rise is paid from the reserve', async () => {
  const CHAINLINK_CLAUSES =
    'Each bad weather day from Chainlink adds a day to the deadlines, up to 10 days. If steel goes up more than 10%, pay the extra, up to 5%.';
  const WEATHER = 4;
  const COST = 3;
  const world = await startWorld(build(`${BIG} ${CHAINLINK_CLAUSES}`).deal);
  const { sim, state } = world;
  const view = fn => world.chain.view(world.contract, fn);
  assert.equal(sim.total, 52500n * DOLLAR);
  await world.act('Ben', 'fund');
  await world.report(WEATHER, 3);
  assert.equal((await world.report(WEATHER, 2)).why, "the count can't go down");
  world.wait(63 * DAY);
  assert.equal(sim.penalty(), 0);
  assert.equal(await view('penalty'), 0n);
  world.wait(1);
  assert.equal(await view('penalty'), 500n);
  await world.report(WEATHER, 99);
  assert.equal(state.extraDays, 10);
  assert.equal(await view('extraDays'), 10n);
  assert.equal(await view('penalty'), 0n);

  await world.report(COST, 1000);
  assert.equal(await view('extraPart'), 0n);
  await world.report(COST, 1001);
  assert.equal(await view('extraPart'), 1n);
  await world.report(COST, 1300);
  for (const name of ['Cara', 'Dev']) await world.act(name, 'approve', 0);
  assert.equal(state.owed.Ana, (20600n * DOLLAR * 9n) / 10n);
  assert.equal(state.owed.Ben, 400n * DOLLAR);
  await world.check();
  assert.equal((await world.report(COST, 5, { from: 'Ben' })).why, 'only Chainlink');
  await world.report(COST, 5, { metadata: '0x' + '11'.repeat(42) + at(5).slice(2) });
  await world.report(COST, 9000);
  assert.equal(await view('extraPart'), 500n);

  world.wait((190 - 63) * DAY - 2);
  assert.equal((await world.act('Ben', 'refund')).why, 'too early');
  world.wait(1);
  await world.act('Ben', 'refund');
  assert.equal(state.owed.Ben, 400n * DOLLAR + 31500n * DOLLAR);
  await world.check();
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
