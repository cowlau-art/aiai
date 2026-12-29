// Say a deal back in plain English, built from the parsed structure and not from what was typed.
// test/roundtrip.test.js checks that parsing this sentence gives exactly the same deal.
import { KINDS } from './kinds.js';
import { restateExtras } from './project.js';
import { sayDuration, sayMoney } from './units.js';
const lo = who => (who === 'You' ? 'you' : who),
  up = who => who[0].toUpperCase() + who.slice(1);
const v = (who, one, many) => (who === 'You' ? many : one);
export function restate(d) {
  if (KINDS[d.kind]) return KINDS[d.kind].restate(d);
  const $ = a => sayMoney(a, d.asset),
    stop = d.cancel ? ` ${up(d.payer)} can cancel.` : '';
  if (d.kind === 'split') {
    const names = d.shares.map(s => lo(s.to)),
      list = a => a.slice(0, -1).join(', ') + ' and ' + a.at(-1),
      cur = d.asset === 'eth' ? 'ETH' : 'USDC';
    return d.shares.every(s => s.share === 1)
      ? `Split every payment equally between ${list(names)}, in ${cur}.`
      : `Split every payment ${list(d.shares.map(s => `${s.share / 100}% to ${lo(s.to)}`))}, in ${cur}.`;
  }
  if (d.kind === 'vesting')
    return `${up(d.payer)} ${v(d.payer, 'vests', 'vest')} ${$(d.total)} to ${lo(d.payee)} over ${sayDuration(d.over)}${d.cliff ? ` with a ${sayDuration(d.cliff)} cliff` : ''}.${stop}`;
  const pays = `${up(d.payer)} ${v(d.payer, 'pays', 'pay')} ${lo(d.payee)} `;
  if (d.kind === 'installments')
    return d.count === 1
      ? `${pays}${$(d.amount)} after ${sayDuration(d.every)}.${stop}`
      : `${pays}${$(d.amount)} every ${d.every.n === 1 ? d.every.unit : sayDuration(d.every)} ${d.count} times.${stop}`;
  return `${pays}${d.milestones.map(s => `${$(s.amount)} when ${s.when}`).join(', then ')}. ${d.votes ? '' : `${up(d.approver)} ${v(d.approver, 'approves', 'approve')}. `}Refund ${lo(d.payer)} after ${sayDuration(d.refundAfter)}.${d.kind === 'project' ? ' ' + restateExtras(d) : ''}`;
}
