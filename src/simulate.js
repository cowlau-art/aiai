// The same rules as the Solidity, in JavaScript, so a deal can be played through before any code is deployed.
// test/evm.test.js runs random histories through this and through the compiled contract and compares every step.
import { KINDS } from './kinds.js';
import { reserve, simulateProject } from './project.js';
import { seconds } from './units.js';

const refuse = why => ({ ok: false, why });
const accept = (to, amount) => ({ ok: true, to, amount });

export function simulate(deal) {
  if (KINDS[deal.kind]) return KINDS[deal.kind].simulate(deal);
  if (deal.kind === 'project') return simulateProject(deal);

  const state = {
    now: 0,
    held: 0n,
    fundedAt: null,
    paid: {}, // what each person has been paid, except the payer
    back: 0n, // what went back to the payer
    released: [],
    refunded: false,
    claimed: 0n,
    cancelledAt: null,
    received: 0n,
    out: [], // for a split, what each person has taken
  };
  const send = (to, amount) => {
    state.held -= amount;
    if (to === deal.payer) state.back += amount;
    else state.paid[to] = (state.paid[to] || 0n) + amount;
    return accept(to, amount);
  };
  const wait = secs => {
    state.now += secs;
  };
  if (deal.kind === 'split') return simulateSplit(deal, { state, send, wait });

  const total = totalOf(deal);
  const fund = who => {
    if (who !== deal.payer) return refuse('only payer');
    if (state.fundedAt !== null) return refuse('already funded');
    state.fundedAt = state.now;
    state.held = total;
    return accept(null, total);
  };
  const shared = { state, send, wait, fund, total };
  return deal.kind === 'escrow' ? simulateEscrow(deal, shared) : simulateClock(deal, shared);
}

function simulateSplit({ shares }, { state, send, wait }) {
  const allShares = BigInt(shares.reduce((sum, { share }) => sum + share, 0));
  state.out = shares.map(() => 0n);
  const due = i => (state.received * BigInt(shares[i].share)) / allShares - state.out[i];
  return {
    state,
    wait,
    due,
    deposit(amount) {
      state.received += BigInt(amount);
      state.held += BigInt(amount);
      return accept(null, BigInt(amount));
    },
    release(i) {
      if (!shares[i]) return refuse('no such share');
      const amount = due(i);
      if (amount === 0n) return refuse('nothing due');
      state.out[i] += amount;
      return send(shares[i].to, amount);
    },
  };
}

function simulateEscrow({ payer, payee, approver, milestones, refundAfter }, { state, send, wait, fund, total }) {
  state.released = milestones.map(() => false);
  let paidOut = 0n;
  const refundDate = () => state.fundedAt + seconds(refundAfter);
  return {
    state,
    wait,
    fund,
    total,
    approve(who, step) {
      if (who !== approver) return refuse('only approver');
      if (state.fundedAt === null) return refuse('not funded');
      if (!milestones[step]) return refuse('no such step');
      if (state.released[step]) return refuse('already released');
      if (state.now >= refundDate()) return refuse('too late');
      state.released[step] = true;
      const amount = BigInt(milestones[step].amount);
      paidOut += amount;
      return send(payee, amount);
    },
    refund(who) {
      if (who !== payer) return refuse('only payer');
      if (state.fundedAt === null) return refuse('not funded');
      if (state.now < refundDate()) return refuse('too early');
      if (state.refunded) return refuse('already refunded');
      if (total === paidOut) return refuse('nothing left');
      state.refunded = true;
      return send(payer, total - paidOut);
    },
  };
}

// Installments and vesting: nobody approves anything, the money is earned as time passes.
function simulateClock(deal, { state, send, wait, fund, total }) {
  const { payer, payee } = deal;
  const earned = () => {
    if (state.fundedAt === null) return 0n;
    const time = (state.cancelledAt ?? state.now) - state.fundedAt;
    if (deal.kind === 'installments') {
      const periods = Math.min(Math.floor(time / seconds(deal.every)), deal.count);
      return BigInt(periods) * BigInt(deal.amount);
    }
    if (deal.cliff && time < seconds(deal.cliff)) return 0n;
    return time >= seconds(deal.over) ? total : (total * BigInt(time)) / BigInt(seconds(deal.over));
  };
  const sim = {
    state,
    wait,
    fund,
    total,
    earned,
    claim(who) {
      if (who !== payee) return refuse('only payee');
      if (state.fundedAt === null) return refuse('not funded');
      const amount = earned() - state.claimed;
      if (amount === 0n) return refuse('nothing due');
      state.claimed += amount;
      return send(payee, amount);
    },
  };
  if (deal.cancel)
    sim.cancel = who => {
      if (who !== payer) return refuse('only payer');
      if (state.fundedAt === null) return refuse('not funded');
      if (state.cancelledAt !== null) return refuse('already cancelled');
      const amount = total - earned();
      if (amount === 0n) return refuse('nothing left');
      state.cancelledAt = state.now;
      return send(payer, amount);
    };
  return sim;
}

export function totalOf(deal) {
  if (deal.milestones)
    return deal.milestones.reduce((sum, { amount }) => sum + BigInt(amount) + reserve(deal, amount), 0n);
  if (deal.kind === 'installments') return BigInt(deal.amount) * BigInt(deal.count);
  if (deal.kind === 'vesting') return BigInt(deal.total);
  return 0n;
}
