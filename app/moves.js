// Who can press what in the simpler deals. Each move is { who, label, fn, run }, where fn is the contract function.
import { midSentence } from './page.js';

const STRANGER = 'A stranger';

export function movesFor(deal, sim, money) {
  const moves = [];
  const add = (who, label, fn, run) => moves.push({ who, label, fn, run });
  const { payer, payee } = deal;

  if (deal.kind === 'split') {
    deal.shares.forEach((share, i) => add(share.to, 'Take my share', 'release', () => sim.release(i)));
    return moves;
  }
  add(payer, `Put in ${money(sim.total)}`, 'fund', () => sim.fund(payer));

  if (deal.kind === 'project') {
    projectMoves(deal, sim, add);
  } else if (deal.kind === 'escrow') {
    deal.milestones.forEach((step, i) =>
      add(deal.approver, `Approve: ${step.when}`, 'approve', () => sim.approve(deal.approver, i)),
    );
    add(payer, 'Take the refund', 'refund', () => sim.refund(payer));
    add(STRANGER, 'Try to approve a payment', 'approve', () => sim.approve(STRANGER, 0));
  } else {
    add(payee, 'Take what’s due', 'claim', () => sim.claim(payee));
    if (deal.cancel) add(payer, 'Cancel the rest', 'cancel', () => sim.cancel(payer));
    add(STRANGER, 'Try to take the money', 'claim', () => sim.claim(STRANGER));
  }
  return moves;
}

function projectMoves(deal, sim, add) {
  const { payer, payee, judge, milestones } = deal;
  const { left, released, heldPart } = sim.state;
  for (const voter of sim.voters) {
    milestones.forEach((step, i) => {
      if (released[i]) return;
      add(voter, `${deal.votes ? 'Vote yes' : 'Approve'}: ${step.when}`, 'approve', () => sim.approve(voter, i));
    });
  }
  if (deal.hold) {
    milestones.forEach((step, i) => {
      if (heldPart[i]) add(payee, `Collect the holdback: ${step.when}`, 'releaseHeld', () => sim.releaseHeld(i));
    });
  }
  for (const side of [payer, payee]) add(side, 'Take my money out', 'withdraw', () => sim.withdraw(side));
  add(payer, 'Take the refund', 'refund', () => sim.refund(payer));
  if (judge) {
    for (const side of [payer, payee]) add(side, 'Start an argument', 'freeze', () => sim.freeze(side));
    const rule = (label, amount) => add(judge, label, 'rule', () => sim.rule(judge, amount));
    rule(`Give ${midSentence(payee)} what’s left`, left);
    rule('Split what’s left', left / 2n);
    rule(`Give ${midSentence(payer)} what’s left`, 0n);
    add(STRANGER, 'Restart it if the judge never answers', 'unfreeze', () => sim.unfreeze());
  }
  add(STRANGER, 'Try to approve a payment', 'approve', () => sim.approve(STRANGER, 0));
}
