// Say a deal back in plain English, built from the parsed structure and not from what was typed.
// test/parse.test.js checks that parsing this sentence gives exactly the same deal.
import { KINDS } from './kinds.js';
import { restateExtras } from './project.js';
import { capitalize, does, joinNames, lowerYou, sayPercent } from './shared.js';
import { sayDuration, sayMoney } from './units.js';

function restateSplit({ shares, asset }) {
  const currency = asset === 'eth' ? 'ETH' : 'USDC';
  if (shares.every(({ share }) => share === 1))
    return `Split every payment equally between ${joinNames(shares.map(({ to }) => to))}, in ${currency}.`;
  const parts = shares.map(({ to, share }) => `${sayPercent(share)} to ${lowerYou(to)}`);
  return `Split every payment ${joinNames(parts)}, in ${currency}.`;
}

function restateVesting({ payer, payee, total, over, cliff, asset }) {
  const wait = cliff ? ` with a ${sayDuration(cliff)} cliff` : '';
  return `${does(payer, 'vest')} ${sayMoney(total, asset)} to ${lowerYou(payee)} over ${sayDuration(over)}${wait}.`;
}

function restateInstallments({ payer, payee, amount, every, count, asset }) {
  const period = every.n === 1 ? every.unit : sayDuration(every);
  const schedule = count === 1 ? `after ${sayDuration(every)}` : `every ${period} ${count} times`;
  return `${does(payer, 'pay')} ${lowerYou(payee)} ${sayMoney(amount, asset)} ${schedule}.`;
}

function restateApproved(deal) {
  const { payer, payee, approver, milestones, refundAfter, votes, asset } = deal;
  const steps = milestones.map(step => `${sayMoney(step.amount, asset)} when ${step.when}`).join(', then ');
  const sentences = [`${does(payer, 'pay')} ${lowerYou(payee)} ${steps}.`];
  if (!votes) sentences.push(`${does(approver, 'approve')}.`);
  sentences.push(`Refund ${lowerYou(payer)} after ${sayDuration(refundAfter)}.`);
  if (deal.kind === 'project') sentences.push(restateExtras(deal));
  return sentences.join(' ');
}

export function restate(deal) {
  if (KINDS[deal.kind]) return KINDS[deal.kind].restate(deal);
  if (deal.kind === 'split') return restateSplit(deal);
  if (deal.kind === 'escrow' || deal.kind === 'project') return restateApproved(deal);
  const cancel = deal.cancel ? ` ${capitalize(deal.payer)} can cancel.` : '';
  return (deal.kind === 'vesting' ? restateVesting(deal) : restateInstallments(deal)) + cancel;
}
