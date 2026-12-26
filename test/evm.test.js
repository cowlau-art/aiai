// The strongest check here: every contract is compiled and run on a real Ethereum virtual machine, next to the
// JavaScript simulator. Random people do random things at random times. Both must agree on every success, every
// refusal and its reason, and every balance.
import test from 'node:test';
import assert from 'node:assert/strict';
import solc from 'solc';
import { VM } from '@ethereumjs/vm';
import { Common, Hardfork } from '@ethereumjs/common';
import { Account, Address, hexToBytes, bytesToHex } from '@ethereumjs/util';
import { Interface, AbiCoder } from 'ethers';
import { build, seconds, simulate, solidity } from '../src/index.js';
import { randomDeal, rng } from './random.js';

const TOKENS = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract Token { mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance;
  function mint(address a, uint256 x) external { balanceOf[a] += x; }
  function approve(address s, uint256 x) external returns (bool) { allowance[msg.sender][s] = x; return true; }
  function _move(address f, address t, uint256 x) internal { require(balanceOf[f] >= x, "balance"); balanceOf[f] -= x; balanceOf[t] += x; }
  function transfer(address t, uint256 x) external virtual returns (bool) { _move(msg.sender, t, x); return true; }
  function transferFrom(address f, address t, uint256 x) external virtual returns (bool) { require(allowance[f][msg.sender] >= x, "allowance"); allowance[f][msg.sender] -= x; _move(f, t, x); return true; } }
contract Quiet { mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance;
  function mint(address a, uint256 x) external { balanceOf[a] += x; }
  function approve(address s, uint256 x) external { allowance[msg.sender][s] = x; }
  function _move(address f, address t, uint256 x) internal { require(balanceOf[f] >= x, "balance"); balanceOf[f] -= x; balanceOf[t] += x; }
  function transfer(address t, uint256 x) external { _move(msg.sender, t, x); }
  function transferFrom(address f, address t, uint256 x) external { require(allowance[f][msg.sender] >= x, "allowance"); allowance[f][msg.sender] -= x; _move(f, t, x); } }
contract Liar is Token { function transfer(address, uint256) external pure override returns (bool) { return false; } }
contract Thief { address target; bytes data; uint256 public tries;
  function aim(address t, bytes calldata d) external { target = t; data = d; }
  function go() external { (bool ok, bytes memory r) = target.call(data); if (!ok) assembly { revert(add(r, 32), mload(r)) } }
  receive() external payable { tries++; (bool ok, ) = target.call(data); ok; } }`;

function compile(source) {
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'a.sol': { content: source } }, settings: { evmVersion: 'paris', optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  assert.deepEqual((out.errors || []).map(e => e.formattedMessage), [], source); // warnings count as failures too
  return Object.fromEntries(Object.entries(out.contracts['a.sol']).map(([k, c]) => [k, { iface: new Interface(c.abi), code: '0x' + c.evm.bytecode.object }]));
}
const tokens = compile(TOKENS);
const at = n => '0x' + (0x1000 + n).toString(16).padStart(40, '0');

async function chain() {
  const vm = await VM.create({ common: new Common({ chain: 'mainnet', hardfork: Hardfork.Paris }) });
  const c = { now: 1_700_000_000,
    async raw(from, to, data, value = 0n) {
      const r = await vm.evm.runCall({ caller: Address.fromString(from), origin: Address.fromString(from), to: to && Address.fromString(to), data: hexToBytes(data), value, gasLimit: 30_000_000n,
        block: { header: { number: 1n, cliqueSigner: () => Address.zero(), coinbase: Address.zero(), timestamp: BigInt(c.now), difficulty: 0n, prevRandao: new Uint8Array(32), gasLimit: 30_000_000n, baseFeePerGas: 0n, getBlobGasPrice: () => 1n } } });
      const e = r.execResult, ret = bytesToHex(e.returnValue);
      if (e.exceptionError) return { ok: false, why: ret.startsWith('0x08c379a0') ? AbiCoder.defaultAbiCoder().decode(['string'], '0x' + ret.slice(10))[0] : String(e.exceptionError.error) };
      return { ok: true, ret, address: r.createdAddress?.toString() };
    },
    async deploy(from, art, args = []) { const r = await c.raw(from, null, art.code + art.iface.encodeDeploy(args).slice(2)); if (!r.ok) throw Error('deploy: ' + r.why); return { address: r.address, iface: art.iface }; },
    call: (from, k, fn, args = [], value = 0n) => c.raw(from, k.address, k.iface.encodeFunctionData(fn, args), value),
    async view(k, fn, args = []) { const r = await c.call(at(0), k, fn, args); assert.ok(r.ok, `${fn}: ${r.why}`); return k.iface.decodeFunctionResult(fn, r.ret)[0]; },
    give: (a, wei) => vm.stateManager.putAccount(Address.fromString(a), Account.fromAccountData({ balance: wei })),
    eth: async a => (await vm.stateManager.getAccount(Address.fromString(a)))?.balance ?? 0n };
  return c;
}

async function stage(deal, tokenName = 'Token') {
  const c = await chain(), eth = deal.asset === 'eth', art = Object.values(compile(solidity(deal))).find(a => a.iface.fragments.some(f => f.type === 'constructor'));
  const names = deal.kind === 'split' ? deal.shares.map(s => s.to) : [...new Set([deal.payer, deal.payee, deal.approver].filter(Boolean))];
  const who = Object.fromEntries([...names, 'Stranger'].map((n, i) => [n, at(i + 1)]));
  const rich = 10n ** 40n, token = eth ? null : await c.deploy(at(99), tokens[tokenName]);
  const args = deal.kind === 'split' ? [deal.shares.map(s => who[s.to])] : [who[deal.payer], who[deal.payee], ...(deal.approver && deal.approver !== deal.payer ? [who[deal.approver]] : [])];
  const k = await c.deploy(at(98), art, eth ? args : [...args, token.address]);
  if (eth) await c.give(at(50), rich); else await c.call(at(50), token, 'mint', [at(50), rich]);
  if (deal.payer) if (eth) await c.give(who[deal.payer], rich); else { await c.call(at(50), token, 'mint', [who[deal.payer], rich]); await c.call(who[deal.payer], token, 'approve', [k.address, rich]); }
  return { c, k, who, token, rich, eth, balance: a => eth ? c.eth(a) : c.view(token, 'balanceOf', [a]) };
}

async function play(deal, r, steps, tokenName) {
  const s = await stage(deal, tokenName), sim = simulate(deal), log = [solidity(deal).split('\n')[3]];
  const people = Object.keys(s.who), span = deal.refundAfter || deal.over || (deal.every && { ...deal.every, n: deal.every.n * deal.count });
  for (let i = 0; i < steps; i++) {
    const jump = span ? Math.floor(seconds(span) * r.pick([0, 0, .05, .2, .5, 1])) + r.pick([0, 0, 1, -1]) : 5;
    if (jump > 0) { s.c.now += jump; sim.wait(jump); }
    let act, mine, theirs; const from = r.f() < .7 ? null : r.pick(people);
    if (deal.kind === 'split') {
      if (r.f() < .4) { const x = BigInt(r.int(0, 1e6)) * r.pick([1n, 999983n]); act = `deposit ${x}`; mine = sim.deposit(x);
        theirs = s.eth ? await s.c.raw(at(50), s.k.address, '0x', x) : await s.c.call(at(50), s.token, 'transfer', [s.k.address, x]); }
      else { const n = r.int(0, deal.shares.length); act = `release ${n}`; mine = sim.release(n); theirs = await s.c.call(at(77), s.k, 'release', [n]); }
    } else {
      const fn = r.pick(i === 0 ? ['fund', 'fund', 'claim', 'approve'] : ['fund', 'approve', 'approve', 'approve', 'refund', 'claim', 'claim', 'cancel']);
      if (!sim[fn]) continue;
      const p = from || { fund: deal.payer, refund: deal.payer, cancel: deal.payer, approve: deal.approver, claim: deal.payee }[fn], n = fn === 'approve' ? [r.int(0, deal.milestones.length)] : [];
      act = `${p} ${fn} ${n}`; mine = sim[fn](p, ...n);
      theirs = await s.c.call(s.who[p], s.k, fn, n, fn === 'fund' && s.eth && p === deal.payer && sim.state.fundedAt !== null && mine.ok ? sim.total : 0n);
    }
    log.push(`t=${sim.state.now} ${act} -> ${mine.ok ? 'ok ' + mine.amount : mine.why}`);
    assert.equal(theirs.ok, mine.ok, `${log.join('\n')}\nEVM said: ${theirs.why || 'ok'}`);
    if (!mine.ok) assert.equal(theirs.why, mine.why, log.join('\n'));
    assert.equal(await s.balance(s.k.address), sim.state.held, log.join('\n'));
    if (sim.earned) assert.equal(await s.c.view(s.k, 'earned'), sim.earned(), log.join('\n'));
    for (const [n, a] of Object.entries(s.who)) if (n !== deal.payer) assert.equal(await s.balance(a), sim.state.paid[n] || 0n, `${n}\n${log.join('\n')}`);
    if (deal.payer && sim.state.fundedAt !== null) assert.equal(await s.balance(s.who[deal.payer]), s.rich - sim.total + sim.state.back, log.join('\n'));
  }
  return sim;
}

const GAMES = Number(process.env.GAMES || 120);
test(`${GAMES} random deals: contract and simulator agree on every step`, async () => {
  const r = rng(Number(process.env.SEED || 11)), seen = {};
  for (let i = 0; i < GAMES; i++) { const d = randomDeal(r); seen[`${d.kind} in ${d.asset}`] = (seen[`${d.kind} in ${d.asset}`] || 0) + 1; await play(d, r, 25, r.pick(['Token', 'Quiet'])); }
  assert.equal(Object.keys(seen).length, 8, 'every kind of deal in both currencies');
});

test('the refund date is exact to the second', async () => {
  const { deal } = build('Pay Ana 1 ETH when done. Refund after 30 days'), s = await stage(deal);
  await s.c.call(s.who.You, s.k, 'fund', [], 10n ** 18n);
  s.c.now += 30 * 86400 - 1; assert.equal((await s.c.call(s.who.You, s.k, 'refund')).why, 'too early');
  s.c.now += 1; assert.equal((await s.c.call(s.who.You, s.k, 'approve', [0])).why, 'too late');
  assert.ok((await s.c.call(s.who.You, s.k, 'refund')).ok);
});

test('funding needs the exact amount', async () => {
  const s = await stage(build('Pay Ana 1 ETH when done. Refund after 30 days').deal);
  for (const v of [0n, 10n ** 18n - 1n, 10n ** 18n + 1n]) assert.equal((await s.c.call(s.who.You, s.k, 'fund', [], v)).why, 'wrong amount');
});

test('a token that says no is treated as a failed payment', async () => {
  const s = await stage(build('Pay Ana $5 when done. Refund after 30 days').deal, 'Liar');
  assert.ok((await s.c.call(s.who.You, s.k, 'fund')).ok);
  assert.equal((await s.c.call(s.who.You, s.k, 'approve', [0])).why, 'transfer failed');
  assert.equal(await s.c.view(s.k, 'released', [0]), false);
});

test('a payee that calls back in while being paid gets nothing extra', async () => {
  for (const [text, fn, args] of [['Pay Ana 1 ETH every day 5 times', 'claim', []], ['Vest 9 ETH to Ana over 9 days', 'claim', []]]) {
    const { deal } = build(text), c = await chain(), art = Object.values(compile(solidity(deal)))[0], thief = await c.deploy(at(60), tokens.Thief), payer = at(1);
    await c.give(payer, 10n ** 30n);
    const k = await c.deploy(at(98), art, [payer, thief.address]), total = simulate(deal).total;
    assert.ok((await c.call(payer, k, 'fund', [], total)).ok);
    await c.call(at(60), thief, 'aim', [k.address, k.iface.encodeFunctionData(fn, args)]);
    c.now += 2 * 86400;
    assert.ok((await c.call(at(60), thief, 'go')).ok);
    assert.equal(await c.view(thief, 'tries'), 1n);
    assert.equal(await c.eth(thief.address), 2n * 10n ** 18n);
  }
});

test('a cliff opens on the exact second, and vesting ends with every cent paid', async () => {
  const { deal } = build('Vest $1,000 to Ana over 3 years with a 1 year cliff'), s = await stage(deal);
  assert.ok((await s.c.call(s.who.You, s.k, 'fund')).ok);
  s.c.now += 365 * 86400 - 1; assert.equal((await s.c.call(s.who.Ana, s.k, 'claim')).why, 'nothing due');
  s.c.now += 1; assert.equal(await s.c.view(s.k, 'earned'), 333_333_333n);
  assert.ok((await s.c.call(s.who.Ana, s.k, 'claim')).ok);
  s.c.now += 2 * 365 * 86400; assert.ok((await s.c.call(s.who.Ana, s.k, 'claim')).ok);
  assert.equal(await s.balance(s.who.Ana), 1_000_000_000n); assert.equal(await s.balance(s.k.address), 0n);
});
