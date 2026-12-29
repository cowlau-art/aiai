// The same rules as the Solidity, in JavaScript, so a deal can be played through before any code is deployed.
// test/evm.test.js runs random histories through this and through the compiled contract and compares every step.
import { KINDS } from './kinds.js';
import { reserve, simulateProject } from './project.js';
import { seconds } from './units.js';

export function simulate(d) {
  if (KINDS[d.kind]) return KINDS[d.kind].sim(d);
  if (d.kind === 'project') return simulateProject(d);
  const S = {
    now: 0,
    held: 0n,
    fundedAt: null,
    paid: {},
    back: 0n,
    released: [],
    refunded: false,
    claimed: 0n,
    cancelledAt: null,
    received: 0n,
    out: [],
  };
  const fail = why => ({ ok: false, why }),
    good = (to, amount) => ({ ok: true, to, amount });
  const send = (to, amount) => {
    S.held -= amount;
    if (to === d.payer) S.back += amount;
    else S.paid[to] = (S.paid[to] || 0n) + amount;
    return good(to, amount);
  };
  const wait = secs => {
    S.now += secs;
  };

  if (d.kind === 'split') {
    const all = BigInt(d.shares.reduce((a, s) => a + s.share, 0));
    S.out = d.shares.map(() => 0n);
    const due = i => (S.received * BigInt(d.shares[i].share)) / all - S.out[i];
    return {
      state: S,
      wait,
      due,
      deposit(amount) {
        S.received += BigInt(amount);
        S.held += BigInt(amount);
        return good(null, BigInt(amount));
      },
      release(i) {
        if (!d.shares[i]) return fail('no such share');
        const x = due(i);
        if (x === 0n) return fail('nothing due');
        S.out[i] += x;
        return send(d.shares[i].to, x);
      },
    };
  }

  const total = totalOf(d);
  const fund = who => {
    if (who !== d.payer) return fail('only payer');
    if (S.fundedAt !== null) return fail('already funded');
    S.fundedAt = S.now;
    S.held = total;
    return good(null, total);
  };
  if (d.kind === 'escrow') {
    S.released = d.milestones.map(() => false);
    let out = 0n;
    const end = () => S.fundedAt + seconds(d.refundAfter);
    return {
      state: S,
      wait,
      fund,
      total,
      approve(who, i) {
        if (who !== d.approver) return fail('only approver');
        if (S.fundedAt === null) return fail('not funded');
        if (!d.milestones[i]) return fail('no such step');
        if (S.released[i]) return fail('already released');
        if (S.now >= end()) return fail('too late');
        S.released[i] = true;
        const x = BigInt(d.milestones[i].amount);
        out += x;
        return send(d.payee, x);
      },
      refund(who) {
        if (who !== d.payer) return fail('only payer');
        if (S.fundedAt === null) return fail('not funded');
        if (S.now < end()) return fail('too early');
        if (S.refunded) return fail('already refunded');
        if (total === out) return fail('nothing left');
        S.refunded = true;
        return send(d.payer, total - out);
      },
    };
  }

  const earned = () => {
    if (S.fundedAt === null) return 0n;
    const t = (S.cancelledAt ?? S.now) - S.fundedAt;
    if (d.kind === 'installments')
      return BigInt(Math.min(Math.floor(t / seconds(d.every)), d.count)) * BigInt(d.amount);
    if (d.cliff && t < seconds(d.cliff)) return 0n;
    return t >= seconds(d.over) ? total : (total * BigInt(t)) / BigInt(seconds(d.over));
  };
  const sim = {
    state: S,
    wait,
    fund,
    total,
    earned,
    claim(who) {
      if (who !== d.payee) return fail('only payee');
      if (S.fundedAt === null) return fail('not funded');
      const x = earned() - S.claimed;
      if (x === 0n) return fail('nothing due');
      S.claimed += x;
      return send(d.payee, x);
    },
  };
  if (d.cancel)
    sim.cancel = who => {
      if (who !== d.payer) return fail('only payer');
      if (S.fundedAt === null) return fail('not funded');
      if (S.cancelledAt !== null) return fail('already cancelled');
      const x = total - earned();
      if (x === 0n) return fail('nothing left');
      S.cancelledAt = S.now;
      return send(d.payer, x);
    };
  return sim;
}
export function totalOf(d) {
  if (d.milestones) return d.milestones.reduce((a, s) => a + BigInt(s.amount) + reserve(d, s.amount), 0n);
  return d.kind === 'installments' ? BigInt(d.amount) * BigInt(d.count) : d.kind === 'vesting' ? BigInt(d.total) : 0n;
}
