// The nine bigger kinds. Random deals of each kind are written out, read back, compiled, and played beside the simulator by
// random people pressing random buttons, with random prices and reports from a stand-in for Chainlink.
//   GAMES, STEPS and SEED change the run. KIND=loan,pool runs only those kinds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AbiCoder } from 'ethers';
import { DAY, parse, restate, simulate, solidity } from '../src/index.js';
import { KINDS } from '../src/kinds.js';
import { trace } from '../src/trace.js';
import { at, compileAll, startChain, testContract } from './chain.js';
import { rng, sortedJson } from './random.js';

const GAMES = Number(process.env.GAMES || 12);
const STEPS = Number(process.env.STEPS || 70);
const SEED = Number(process.env.SEED || 1);
const only = (process.env.KIND || '').split(',').filter(Boolean);
const kinds = Object.values(KINDS).filter(({ id }) => !only.length || only.includes(id));

const RICH_DOLLARS = 10n ** 36n;
const RICH_ETHER = 10n ** 40n;
const DEPLOYER = at(99);
const FORWARDER = at(900);
const WORKFLOW_OWNER = at(901);
// The workflow's id, its name, its owner, and two bytes that Chainlink adds at the end.
const METADATA = '0x' + '11'.repeat(32) + '22'.repeat(10) + WORKFLOW_OWNER.slice(2) + '0001';
const { Token } = compileAll({ 'Tokens.sol': testContract('Tokens.sol') });
const { PriceFeed } = compileAll({ 'PriceFeed.sol': testContract('PriceFeed.sol') });
const encodeReport = ([what, value]) => AbiCoder.defaultAbiCoder().encode(['uint256', 'int256'], [what, value]);

const randomOf = (kind, dice) => ({ kind: kind.id, ...kind.random(dice) });

// Some fields only repeat who said a sentence, like "Refund Ben". The random deals don't always fill them in the same way.
const REPEATS = ['left', 'refundTo', 'buyer', 'payer', 'taker', 'insurer', 'covered'];
const mainFields = deal => Object.fromEntries(Object.entries(deal).filter(([name]) => !REPEATS.includes(name)));

for (const kind of kinds)
  test(`${kind.id}: 500 random deals survive being written out and read back`, () => {
    const dice = rng(SEED);
    for (let i = 0; i < 500; i++) {
      const deal = randomOf(kind, dice);
      const text = restate(deal);
      const back = parse(text);
      assert.ok(back.ok, text + JSON.stringify(back.issues));
      assert.equal(restate(back.deal), text);
      assert.equal(sortedJson(mainFields(back.deal)), sortedJson(mainFields(deal)));
      assert.equal(solidity(back.deal), solidity(deal));
    }
  });

// A deployed deal beside its simulator. Every move goes to both, and they have to agree.
async function startWorld(deal) {
  const chain = await startChain(1000);
  const code = solidity(deal);
  const codeLines = code.split('\n');
  const compiled = Object.values(compileAll({ 'deal.sol': code })).find(({ size }) => size > 0);
  const sim = simulate(deal);
  const { S: state } = sim;
  const log = [restate(deal)];
  const history = () => log.join('\n');

  const addresses = {};
  const addressOf = name =>
    (addresses[name] ??= name === 'Chainlink' ? FORWARDER : at(100 + Object.keys(addresses).length));
  const token = await chain.deploy(DEPLOYER, Token);
  const priceFeed = await chain.deploy(DEPLOYER, PriceFeed);
  // The constructor's parameters are named after the deal's fields, so they can be filled in by name.
  const known = {
    token: token.address,
    feed: priceFeed.address,
    forwarder: FORWARDER,
    workflowOwner: WORKFLOW_OWNER,
  };
  const args = compiled.iface.deploy.inputs.map(input => {
    const name = input.name.slice(0, -1); // without the underscore
    if (name in known) return known[name];
    assert.ok(name in deal, name);
    return Array.isArray(deal[name]) ? deal[name].map(addressOf) : addressOf(deal[name]);
  });
  const contract = await chain.deploy(DEPLOYER, compiled, args);

  const funded = new Set();
  const giveMoney = async name => {
    if (funded.has(name)) return;
    funded.add(name);
    const person = addressOf(name);
    await chain.setEther(person, RICH_ETHER);
    await chain.call(person, token, 'mint', [person, RICH_DOLLARS]);
    await chain.call(person, token, 'approve', [contract.address, RICH_DOLLARS]);
  };
  // In the simulator, a person in the arguments is { who }.
  const toArgument = value => {
    if (value?.who) return addressOf(value.who);
    return typeof value === 'number' ? BigInt(value) : value;
  };

  // The line-by-line picture has to show real lines, and one refusal at most.
  const checkTrace = (fn, result) => {
    const rows = trace(code, fn, result);
    assert.ok(rows, fn);
    const refusals = rows.filter(row => row.state === 'no');
    assert.equal(refusals.length, result.ok ? 0 : 1, `${fn}: ${result.why}`);
    for (const row of rows) {
      assert.equal(codeLines[row.line - 1].trim(), row.code);
      if (row.why) assert.notEqual(row.text, row.why, `no question for “${row.why}”`);
    }
  };

  const world = {
    sim,
    state,
    chain,
    contract,
    addressOf,
    wait(secs) {
      chain.now += secs;
      sim.wait(secs);
    },
    async setPrice(price) {
      sim.feed(price);
      await chain.call(at(9), priceFeed, 'set', [price]);
    },
    // Plays one move on both sides. `expected` replaces the simulator's answer for things it doesn't model.
    async play(move, { metadata = METADATA, expected } = {}) {
      const { who, fn, args = [], value } = move;
      await giveMoney(who);
      const before = [state.usd, state.eth];
      const result = expected || sim.go(move);
      const callArgs = fn === 'onReport' ? [metadata, encodeReport(args)] : args.map(toArgument);
      const actual = await chain.call(addressOf(who), contract, fn, callArgs, value || 0n);
      const said = args.map(arg => arg?.who || arg);
      log.push(`${who} ${fn}(${said}) ${value || ''} → ${result.ok ? 'ok' : result.why}`);
      assert.equal(actual.ok, result.ok, `${history()}\nEVM: ${actual.why || 'ok'}`);
      if (!result.ok) {
        assert.equal(actual.why, result.why, history());
        assert.deepEqual([state.usd, state.eth], before);
      }
      checkTrace(fn, result);
      return result;
    },
    // Compares what the contract says about itself, and every balance.
    async check() {
      for (const [fn, viewArgs, value] of sim.views()) {
        const actual = await chain.view(contract, fn, viewArgs.map(toArgument));
        const expected = value?.who ? addressOf(value.who) : value;
        assert.equal(String(actual).toLowerCase(), String(expected).toLowerCase(), `${fn}\n${history()}`);
      }
      const dollarsOf = address => chain.view(token, 'balanceOf', [address]);
      assert.equal(await dollarsOf(contract.address), state.usd, 'dollars\n' + history());
      assert.equal(await chain.etherOf(contract.address), state.eth, 'ETH\n' + history());
      for (const name of funded) {
        if (name === 'Chainlink') continue;
        const person = addressOf(name);
        const message = `${name}\n${history()}`;
        assert.equal((await dollarsOf(person)) - RICH_DOLLARS, state.net[name] || 0n, message);
        assert.equal((await chain.etherOf(person)) - RICH_ETHER, state.netEth[name] || 0n, message);
      }
      for (const ledger of ['owed', 'owedEth']) {
        if (!contract.iface.getFunction(ledger)) continue;
        for (const [name, amount] of Object.entries(state[ledger]))
          assert.equal(
            await chain.view(contract, ledger, [addressOf(name)]),
            amount,
            `${ledger} ${name}\n${history()}`,
          );
      }
    },
  };
  return world;
}

// Mostly the moves the page offers, with some of the numbers and people changed.
function randomMove(sim, dice) {
  const move = { ...dice.pick(sim.moves()) };
  if (dice.chance(0.08)) move.who = dice.pick([...sim.people, 'A stranger']);
  if (move.args && dice.chance(0.3))
    move.args = move.args.map(arg => {
      if (typeof arg === 'bigint') return (arg * BigInt(dice.int(0, 30))) / 10n;
      if (typeof arg === 'number' && dice.chance(0.5)) return Math.max(0, arg + dice.int(-1, 1));
      return arg;
    });
  if (move.value !== undefined && dice.chance(0.1)) move.value += 1n;
  return move;
}
function randomReport(sim, dice) {
  const args = dice.chance(0.85) ? dice.pick(sim.facts).args : [dice.int(0, 3), dice.int(-50, 50)];
  return { who: 'Chainlink', fn: 'onReport', args };
}

for (const kind of kinds)
  test(`${kind.id}: ${GAMES} random games, contract and simulator agree on everything`, async () => {
    const dice = rng(SEED + 7);
    const usesPrice = kind.oracle === 'price';
    const seen = new Set();
    for (let game = 0; game < GAMES; game++) {
      const deal = randomOf(kind, dice);
      const world = await startWorld(deal);
      const { sim } = world;
      // The price where the deposit is worth exactly what it backs, which is where the rules change.
      const edgePrice = usesPrice ? (BigInt(deal.floor || deal.amount) * 10n ** 20n) / BigInt(deal.deposit) : null;
      if (usesPrice && dice.chance(0.9)) await world.setPrice(edgePrice + 1n);
      for (let step = 0; step < STEPS; step++) {
        const roll = dice.next();
        if (roll < 0.16) {
          world.wait(dice.pick([1, 3600, 10800, DAY, ...sim.jumps.map(([, secs]) => secs)]));
          if (usesPrice && dice.chance(0.7)) {
            const percent = BigInt(dice.pick([0, 50, 90, 99, 100, 101, 150]));
            await world.setPrice((edgePrice * percent) / 100n + BigInt(dice.int(-1, 1)));
          }
          continue;
        }
        sim.refresh?.();
        const move = sim.facts && roll < 0.4 ? randomReport(sim, dice) : randomMove(sim, dice);
        const result = await world.play(move);
        seen.add(move.fn + (result.ok ? '' : ': ' + result.why));
        if (step % 3 === 0) await world.check();
      }
      await world.check();
    }
    console.log(`# ${kind.id}: ${[...seen].sort().join(', ')}`);
  });

// ---- exact edges, on deals written in words
const DOLLAR = 10n ** 6n;
const ETHER = 10n ** 18n;
const USD_PER_ETH = 10n ** 8n; // Chainlink's price has 8 decimals

async function open(text, price) {
  const result = parse(text);
  assert.ok(result.ok, JSON.stringify(result.issues));
  const world = await startWorld(result.deal);
  if (price) await world.setPrice(price);
  // Plays a move, compares everything, and returns the reason if it was refused.
  world.act = async (who, fn, args, value) => {
    const move = await world.play({ who, fn, args, value });
    await world.check();
    return move.ok ? 'ok' : move.why;
  };
  return world;
}

if (!only.length) {
  test('loan: healthy, exactly at the limit, one cent under, late, and an old price', async () => {
    const openLoan = async () => {
      const world = await open(
        'Ben borrows $1,000 from Ana and leaves 1 ETH. Ben pays back $1,100 within 30 days. Ana can take the ETH if it’s worth less than $1,300.',
        2000n * USD_PER_ETH,
      );
      assert.equal(await world.act('Ben', 'deposit', [], ETHER), 'ok');
      assert.equal(await world.act('Ana', 'lend'), 'ok');
      return world;
    };
    const HEALTHY = 'the loan is healthy';

    const falling = await openLoan();
    assert.equal(await falling.act('Ana', 'takeDeposit'), HEALTHY);
    await falling.setPrice(1300n * USD_PER_ETH);
    assert.equal(await falling.act('Ana', 'takeDeposit'), HEALTHY);
    await falling.setPrice(1300n * USD_PER_ETH - 100n);
    assert.equal(await falling.act('Ana', 'takeDeposit'), 'ok');
    assert.ok(falling.state.owedEth.Ben > 0n);

    const late = await openLoan();
    late.wait(30 * DAY - 1);
    await late.setPrice(5000n * USD_PER_ETH);
    assert.equal(await late.act('Ana', 'takeDeposit'), HEALTHY);
    late.wait(1);
    assert.equal(await late.act('Ana', 'takeDeposit'), 'ok');
    assert.equal(late.state.owedEth.Ana, (ETHER * 1100n) / 5000n);

    const quiet = await openLoan();
    quiet.wait(10799);
    assert.equal(await quiet.act('Ana', 'takeDeposit'), HEALTHY);
    quiet.wait(1);
    assert.equal(await quiet.act('Ana', 'takeDeposit'), 'old price');
    await quiet.setPrice(0n);
    assert.equal(await quiet.act('Ana', 'takeDeposit'), 'no price');
    await quiet.setPrice(500n * USD_PER_ETH);
    assert.equal(await quiet.act('Ana', 'takeDeposit'), 'ok');
    assert.equal(quiet.state.owedEth.Ana, ETHER);
    assert.equal(quiet.state.owedEth.Ben || 0n, 0n);

    const paidLate = await openLoan();
    paidLate.wait(40 * DAY);
    assert.equal(await paidLate.act('Ben', 'repay'), 'ok');
    assert.equal(paidLate.state.owedEth.Ben, ETHER);
  });

  test('priced: exact change, a deposit that falls short, and an old price', async () => {
    const TEXT =
      'Ben pays Ana $2,000 in ETH when the site is live. Ben approves. Ben leaves 1 ETH. Refund Ben after 60 days.';
    const covered = await open(TEXT, 4000n * USD_PER_ETH);
    await covered.act('Ben', 'fund', [], ETHER);
    await covered.act('Ben', 'approve');
    assert.equal(covered.state.owedEth.Ana, ETHER / 2n);
    assert.equal(covered.state.owedEth.Ben, ETHER / 2n);

    const short = await open(TEXT, 1500n * USD_PER_ETH);
    await short.act('Ben', 'fund', [], ETHER);
    short.wait(10800);
    assert.equal(await short.act('Ben', 'approve'), 'old price');
    await short.setPrice(1500n * USD_PER_ETH);
    await short.act('Ben', 'approve');
    assert.equal(short.state.owedEth.Ana, ETHER);
    assert.equal(short.state.unpaid, 500n * DOLLAR);
  });

  test('cover: exactly at the limit doesn’t pay, one hundredth over does, and only our workflow counts', async () => {
    const world = await open(
      'Zed covers Ana for $5,000. Ana pays $200 for it. Pay out if the flight delay is above 120 minutes. Cover ends after 7 days.',
    );
    const { state, chain, contract } = world;
    await world.act('Zed', 'fund');
    await world.act('Ana', 'buy');
    await world.act('Chainlink', 'onReport', [0, 12000]);
    assert.equal(state.settled, false);

    const report = { who: 'Chainlink', fn: 'onReport', args: [0, 99999] };
    const expected = { ok: false, why: 'not our workflow' };
    const someoneElse = '0x' + '11'.repeat(42) + at(5).slice(2);
    const tooShort = '0x' + '11'.repeat(61);
    for (const metadata of [someoneElse, tooShort]) await world.play(report, { metadata, expected });

    world.wait(7 * DAY - 1);
    assert.equal(await world.act('Zed', 'finish'), 'still covered');
    await world.act('Chainlink', 'onReport', [0, 12001]);
    assert.equal(state.owed.Ana, 5000n * DOLLAR);

    const ERC165 = '0x01ffc9a7';
    const receiver = contract.iface.getFunction('onReport').selector;
    for (const [id, isSupported] of [
      [ERC165, true],
      [receiver, true],
      ['0xffffffff', false],
    ])
      assert.equal(await chain.view(contract, 'supportsInterface', [id]), isSupported);
  });

  test('delivery: spoilage stops at its limit, even with an absurd count', async () => {
    for (const [badHours, cut] of [
      [0, 0n],
      [3, 1500n],
      [9, 4500n],
      [10, 5000n],
      [11, 5000n],
      [2 ** 50, 5000n],
    ]) {
      const world = await open(
        'The shop pays Ana $10,000 when Chainlink reports the delivery. Each hour above 8 degrees takes off 5%, up to 50%. Refund the shop after 30 days.',
      );
      await world.act('the shop', 'fund');
      await world.act('Chainlink', 'onReport', [2, badHours]);
      if (badHours)
        assert.equal(await world.act('Chainlink', 'onReport', [2, badHours - 1]), "the count can't go down");
      await world.act('Chainlink', 'onReport', [1, 0]);
      assert.equal(world.state.owed['the shop'] || 0n, cut * DOLLAR);
    }
  });

  test('delivery: a limit that isn’t a whole number of hours, and the last second', async () => {
    const TEXT =
      'The shop pays Ana $10,000 when Chainlink reports the delivery. Each hour below -5 degrees takes off 3%, up to 50%. Refund the shop after 30 days.';
    const spoiled = await open(TEXT);
    await spoiled.act('the shop', 'fund');
    await spoiled.act('Chainlink', 'onReport', [2, 17]);
    await spoiled.act('Chainlink', 'onReport', [1, 0]);
    assert.equal(spoiled.state.owed.Ana, 5000n * DOLLAR);

    const late = await open(TEXT);
    await late.act('the shop', 'fund');
    late.wait(30 * DAY - 1);
    assert.equal(await late.act('the shop', 'refund'), 'too early');
    late.wait(1);
    assert.equal(await late.act('Chainlink', 'onReport', [1, 0]), 'too late');
    assert.equal(await late.act('the shop', 'refund'), 'ok');
  });

  test('pool: exactly the least they asked for is enough, one more isn’t', async () => {
    const world = await open('Ana opens a pool with 10 ETH and $30,000. Each trade pays 0.3%.');
    const startDollars = 30000n * DOLLAR;
    const paid = 1000n * DOLLAR;
    await world.act('Ana', 'open', [], 10n * ETHER);
    const least = (paid * 9970n * 10n * ETHER) / (startDollars * 10000n + paid * 9970n);
    assert.equal(await world.act('Ben', 'buyEth', [paid, least + 1n]), 'price moved');
    assert.equal(await world.act('Ben', 'buyEth', [paid, least]), 'ok');
    const { etherInPool, dollarsInPool } = world.state;
    assert.ok(etherInPool * dollarsInPool > 10n * ETHER * startDollars);
    assert.equal(await world.act('Cara', 'sellEth', [0n], ETHER), 'ok');
  });

  test('wallet: a lost key, a false alarm, and a new day', async () => {
    const world = await open(
      'Ana’s wallet can spend $500 a day. Bigger payments need 2 of Ben, Cara and Dev. They can replace a lost key after 3 days.',
    );
    const newOwner = { who: 'New' };
    const spend = (who, amount) => world.act(who, 'spend', [{ who: 'the shop' }, amount]);
    await world.act('Ana', 'putIn', [10000n * DOLLAR]);
    assert.equal(await spend('Ana', 500n * DOLLAR), 'ok');
    assert.equal(await spend('Ana', 1n), 'over the daily limit');
    world.wait(DAY - 1);
    assert.equal(await spend('Ana', 1n), 'over the daily limit');
    world.wait(1);
    assert.equal(await spend('Ana', 500n * DOLLAR), 'ok');

    await world.act('Ben', 'replace', [newOwner]);
    assert.equal(await world.act('Ana', 'finishReplace'), 'nothing waiting');
    await world.act('Cara', 'replace', [newOwner]);
    assert.equal(await world.act('Dev', 'replace', [newOwner]), 'already waiting');
    await world.act('Ana', 'stopReplace');

    await world.act('Ben', 'replace', [newOwner]);
    await world.act('Cara', 'replace', [newOwner]);
    await world.act('Ana', 'ask', [{ who: 'the shop' }, 9n * DOLLAR]);
    world.wait(3 * DAY - 1);
    assert.equal(await world.act('New', 'finishReplace'), 'too early');
    world.wait(1);
    await world.act('New', 'finishReplace');
    assert.equal(await spend('Ana', 1n), 'only the owner');
    assert.equal(await world.act('Ben', 'agree', [1]), 'not the latest request');
    assert.equal(await spend('New', 1n), 'ok');
  });

  test('club: exactly half isn’t more than half, and a spent fund takes no new money', async () => {
    const world = await open(
      'Ana and Ben pool their money. A payment passes when more than 50% of the money says yes within 7 days. Anyone can leave with their share.',
    );
    for (const name of ['Ana', 'Ben']) await world.act(name, 'putIn', [100n * DOLLAR]);
    await world.act('Ana', 'suggest', [{ who: 'the venue' }, 200n * DOLLAR]);
    await world.act('Ana', 'voteYes');
    assert.ok(world.state.vote);
    world.wait(7 * DAY - 1);
    assert.equal(await world.act('Cara', 'closeVote'), 'still voting');
    await world.act('Ben', 'voteYes');
    assert.equal(world.state.owed['the venue'], 200n * DOLLAR);
    assert.equal(await world.act('Ana', 'putIn', [1n]), 'the fund is spent');
  });

  test('coin: an allowance runs out, and unclaimed coins go back on time', async () => {
    const world = await open(
      'Make 1,000 coins called Cow Coin with the symbol COW. Ben and Cara can each claim 100 within 2 days. Ana gets the rest.',
    );
    const [ana, zed] = [{ who: 'Ana' }, { who: 'Zed' }];
    await world.act('Ana', 'approve', [zed, 5n * ETHER]);
    assert.equal(await world.act('Zed', 'transferFrom', [ana, zed, 5n * ETHER]), 'ok');
    assert.equal(await world.act('Zed', 'transferFrom', [ana, zed, 1n]), 'not allowed that much');
    await world.act('Ben', 'claim');
    world.wait(2 * DAY - 1);
    assert.equal(await world.act('Ana', 'sweep'), 'too early');
    world.wait(1);
    assert.equal(await world.act('Cara', 'claim'), 'too late');
    await world.act('Ana', 'sweep');
    const { chain, contract, addressOf } = world;
    assert.equal(await chain.view(contract, 'balanceOf', [addressOf('Ana')]), 895n * ETHER);
  });

  test('deals that don’t add up are refused', () => {
    for (const text of [
      'Zed covers Zed for $5. Zed pays $1 for it. Pay out if the rain is above 1 inches. Cover ends after 7 days.',
      'Ben borrows $1,000 from Ana and leaves 1 ETH. Ben pays back $900 within 30 days. Ana can take the ETH if it’s worth less than $1,300.',
      'Ben borrows $1,000 from Ana and leaves 1 ETH. Ben pays back $1,100 within 30 days. Ana can take the ETH if it’s worth less than $1,000.',
      'Ana opens a pool with $5 and $5. Each trade pays 1%.',
      'Ana’s wallet can spend $5 a day. Bigger payments need 3 of Ben and Cara.',
      'Ana’s wallet can spend $5 a day. Bigger payments need 1 of Ana and Cara.',
      'Make 100 coins called Moo with the symbol MOO. Ben and Cara can each claim 51 within 2 days. Ana gets the rest.',
      'Ana opens a pool with 1 ETH and $5. Each trade pays 1%. Never close it.',
    ])
      assert.equal(parse(text).ok, false, text);
  });
}
