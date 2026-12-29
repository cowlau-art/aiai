// The term sheet: the whole deal in plain words, with the levers that fulfill it or break it. Each lever names the function
// behind it, and test/terms.test.js checks that every function people can press is explained here.
import { $, E, cents2, list, low, num, pct, s_, up, whole } from './shared.js';
import { reserve } from './project.js';
import { sayDuration as say, sayMoney } from './units.js';
const V = (w, one, many) => (w === 'You' ? many : one),
  is = w => V(w, 'is', 'are'),
  get = w => V(w, 'gets', 'get'),
  their = w => V(w, 'their', 'your'),
  U = up,
  L = low;
const LINK = d =>
  'Chainlink, for getting the facts right. If the source it reads is wrong, the contract acts on it anyway.';

const T = {
  escrow(d) {
    const m = a => sayMoney(a, d.asset),
      total = d.milestones.reduce((a, s) => a + BigInt(s.amount), 0n);
    return {
      title: `${U(d.payer)} ${s_(d.payer, 'pay')} ${L(d.payee)} when the work is approved`,
      parties: [
        [d.payer, 'Pays'],
        [d.payee, 'Gets paid'],
        ...(d.approver !== d.payer ? [[d.approver, 'Approves the work']] : []),
      ],
      terms: [
        ['Total', 'Consideration', m(total)],
        ...d.milestones.map((s, i) => [`Step ${i + 1}`, 'Milestone', `${m(s.amount)} when ${s.when}`]),
        ['Who approves', 'Acceptance', U(d.approver)],
        ['Refund date', 'Long-stop date', `${say(d.refundAfter)} after the money goes in`],
      ],
      keep: [
        [
          `${U(d.payer)} ${s_(d.payer, 'put')} in the full ${m(total)}`,
          'The contract holds it, and the clock starts.',
          'fund',
        ],
        [
          `${U(d.approver)} ${s_(d.approver, 'approve')} a step before the refund date`,
          `That step’s money goes to ${L(d.payee)} right away. It can’t be taken back.`,
          'approve',
        ],
      ],
      breaks: [
        [
          'A step isn’t approved by the refund date',
          `${U(d.payer)} can take back everything that wasn’t approved. Steps already paid stay paid.`,
          'refund',
        ],
        ['The money never goes in', 'Nothing starts, and the contract can’t make anyone pay.', 'fund'],
      ],
      trust: [
        `${U(d.approver)}, to approve work that’s done. The contract can’t check the work, and there’s no appeal.`,
      ],
    };
  },
  project(d) {
    const m = a => sayMoney(a, d.asset),
      total = d.milestones.reduce((a, s) => a + BigInt(s.amount) + reserve(d, s.amount), 0n),
      { votes: v, late: l, hold: h, weather: w, cost: c, judge: j } = d,
      who = v ? `${v.need} of ${list(v.who)}` : U(d.approver),
      move = w ? ' Bad weather days move this back.' : '';
    return {
      title: `${U(d.payer)} ${s_(d.payer, 'pay')} ${L(d.payee)} as the work is approved`,
      parties: [
        [d.payer, 'Pays'],
        [d.payee, 'Does the work and gets paid'],
        ...(v
          ? [[list(v.who), `Vote on each step. ${v.need} ${v.need === 1 ? 'has' : 'have'} to say yes`]]
          : d.approver !== d.payer
            ? [[d.approver, 'Approves the work']]
            : []),
        ...(j ? [[j, 'Decides arguments']] : []),
        ...(w || c ? [['Chainlink', 'Reports facts from outside']] : []),
      ],
      terms: [
        [
          'Total locked up',
          'Consideration',
          m(total) +
            (c
              ? `, including ${m(d.milestones.reduce((a, s) => a + reserve(d, s.amount), 0n))} in case ${c.thing} gets more expensive`
              : ''),
        ],
        ...d.milestones.map((s, i) => [`Step ${i + 1}`, 'Milestone', `${m(s.amount)} when ${s.when}`]),
        ['Who approves', 'Acceptance', who],
        ['Refund date', 'Long-stop date', `${say(d.refundAfter)} after the money goes in.${move}`],
        ...(l
          ? [
              [
                'Late work',
                'Liquidated damages',
                `${pct(l.rate)} off for every ${l.every.unit} started after ${say(l.after)}, up to ${pct(l.max)}.${move}`,
              ],
            ]
          : []),
        ...(w ? [['Bad weather', 'Extension of time', `One extra day for each bad day, up to ${w.max}`]] : []),
        ...(c
          ? [
              [
                'Rising costs',
                'Price escalation',
                `If ${c.thing} rises more than ${pct(c.over)}, the part above that is added, up to ${pct(c.max)} of each payment`,
              ],
            ]
          : []),
        ...(h
          ? [['Held back', 'Retention', `${pct(h.part)} of each payment, for ${say(h.for)} after it’s approved`]]
          : []),
        ...(j
          ? [['Arguments', 'Dispute resolution', `${U(j)} ${s_(j, 'decide')}. Each side can call for it once`]]
          : []),
      ],
      keep: [
        [
          `${U(d.payer)} ${s_(d.payer, 'put')} in the full ${m(total)}`,
          'The contract holds it, and the clock starts.',
          'fund',
        ],
        [
          `${v ? who + ' say yes to' : who + ' ' + s_(d.approver, 'approve')} a step before the refund date`,
          `That step’s money is ready for ${L(d.payee)}${h ? `, except the ${pct(h.part)} held back` : ''}.`,
          'approve',
        ],
        ...(h
          ? [
              [
                `${U(say(h.for))} pass${h.for.n === 1 ? 'es' : ''} after a step is approved`,
                `${U(d.payee)} can have the held-back part too.`,
                'releaseHeld',
              ],
            ]
          : []),
        ['Money is ready', 'Each person takes their own out, whenever they like.', 'withdraw'],
      ],
      breaks: [
        ...(l
          ? [
              [
                'The work is approved late',
                `The payment shrinks by ${pct(l.rate)} a ${l.every.unit}, down to ${pct(10000 - l.max)} of what it was. ${U(d.payer)} ${get(d.payer)} the difference back.`,
                'approve',
              ],
            ]
          : []),
        [
          'A step isn’t approved by the refund date',
          `${U(d.payer)} can take back everything that wasn’t approved. Steps already paid stay paid.`,
          'refund',
        ],
        ...(j
          ? [
              [
                'Either side starts an argument',
                `Everything stops. ${U(j)} ${V(j, 'has', 'have')} 30 days to split what’s still in the contract, and that ends the deal.`,
                'freeze',
              ],
              [
                `${U(j)} ${s_(j, 'rule')}`,
                `${U(d.payee)} ${get(d.payee)} the amount ${L(j)} ${s_(j, 'pick')}, and ${L(d.payer)} ${get(d.payer)} the rest. Money already released isn’t touched.`,
                'rule',
              ],
              [
                `${U(j)} never ${s_(j, 'answer')}`,
                'After 30 days anyone can restart the deal. The refund date doesn’t move.',
                'unfreeze',
              ],
            ]
          : []),
        ...(w || c
          ? [
              [
                [w && 'The weather turns bad', c && `${c.thing} gets expensive`].filter(Boolean).join(', or '),
                `Chainlink reports it, and the contract ${[w && 'moves the dates', c && 'adds the extra to the next payment'].filter(Boolean).join(' or ')}.`,
                'onReport',
              ],
            ]
          : []),
      ],
      trust: [
        `${v ? 'The voters' : U(d.approver)}, to approve work that’s done.`,
        ...(j
          ? [`${U(j)}, to be fair. There’s no appeal.`]
          : ['The refund date, if people disagree. There’s no judge in this deal.']),
        ...(w || c ? [LINK(d)] : []),
      ],
    };
  },
  installments(d) {
    const m = a => sayMoney(a, d.asset),
      total = BigInt(d.amount) * BigInt(d.count);
    return {
      title: `${U(d.payer)} ${s_(d.payer, 'pay')} ${L(d.payee)} ${d.count === 1 ? 'later' : 'on a schedule'}`,
      parties: [
        [d.payer, 'Pays'],
        [d.payee, 'Gets paid'],
      ],
      terms: [
        ['Total locked up', 'Consideration', m(total)],
        ['Each payment', 'Installment', m(d.amount)],
        [
          'How often',
          'Payment schedule',
          d.count === 1
            ? `Once, after ${say(d.every)}`
            : `Every ${d.every.n === 1 ? d.every.unit : say(d.every)}, ${d.count} times`,
        ],
        ['Stopping early', 'Termination for convenience', d.cancel ? `${U(d.payer)} can, at any time` : 'Not allowed'],
      ],
      keep: [
        [
          `${U(d.payer)} ${s_(d.payer, 'put')} in the full ${m(total)}`,
          'The contract holds all of it, so no payment depends on anyone’s goodwill.',
          'fund',
        ],
        ['A payment date passes', `${U(d.payee)} can collect it. Nobody has to approve.`, 'claim'],
      ],
      breaks: [
        ...(d.cancel
          ? [
              [
                `${U(d.payer)} ${s_(d.payer, 'cancel')}`,
                `${U(d.payee)} ${s_(d.payee, 'keep')} every payment already due. The rest goes back.`,
                'cancel',
              ],
            ]
          : []),
        ['The money never goes in', 'Nothing starts, and the contract can’t make anyone pay.', 'fund'],
      ],
      trust: [
        d.cancel
          ? `${U(d.payer)}, not to cancel on a whim.`
          : `Nobody. But if the work stops, ${L(d.payer)} can’t stop the payments.`,
      ],
    };
  },
  vesting(d) {
    const m = a => sayMoney(a, d.asset);
    return {
      title: 'Earned over time',
      parties: [
        [d.payer, 'Grants it'],
        [d.payee, 'Earns it'],
      ],
      terms: [
        ['Total', 'Grant', m(d.total)],
        ['Earned over', 'Vesting period', `${say(d.over)}, a little every second`],
        ['First date', 'Cliff', d.cliff ? `Nothing for ${say(d.cliff)}, then everything earned so far` : 'None'],
        ['Stopping early', 'Termination', d.cancel ? `${U(d.payer)} can, at any time` : 'Not allowed'],
      ],
      keep: [
        [`${U(d.payer)} ${s_(d.payer, 'put')} in the full ${m(d.total)}`, 'The clock starts.', 'fund'],
        [
          d.cliff ? 'The cliff passes' : 'Time passes',
          `${U(d.payee)} can take out whatever is earned so far.`,
          'claim',
        ],
      ],
      breaks: [
        ...(d.cancel
          ? [
              [
                `${U(d.payer)} ${s_(d.payer, 'cancel')}`,
                `${U(d.payee)} ${s_(d.payee, 'keep')} what’s earned.${d.cliff ? ' Before the cliff, that’s nothing.' : ''} The rest goes back.`,
                'cancel',
              ],
            ]
          : []),
        ['The money never goes in', 'Nothing starts.', 'fund'],
      ],
      trust: [
        d.cancel
          ? `${U(d.payer)}, not to cancel right before the cliff or a big date.`
          : `Nobody. But it keeps paying even if ${L(d.payee)} ${s_(d.payee, 'leave')}.`,
      ],
    };
  },
  split(d) {
    const sum = d.shares.reduce((a, s) => a + s.share, 0);
    return {
      title: 'Every payment, split',
      parties: d.shares.map(s => [s.to, sum === 10000 ? `Gets ${s.share / 100}%` : `Gets 1 part in ${sum}`]),
      terms: [
        ['What’s shared', 'Revenue share', 'Everything ever sent to the contract'],
        ['Currency', 'Currency', d.asset === 'eth' ? 'ETH' : 'Digital dollars (USDC)'],
        ['How long', 'Term', 'Forever'],
      ],
      keep: [
        ['Money comes in', 'It’s divided by the shares above.', 'due'],
        ['Someone collects', 'They get their share of everything so far, minus what they already took.', 'release'],
      ],
      breaks: [
        [
          'Someone wants to change the shares',
          'They can’t. You’d need a new contract, and to send new money there.',
          'due',
        ],
        ['A customer pays somewhere else', 'The contract never sees it, so it isn’t shared.', 'due'],
      ],
      trust: ['Everyone, to send the money through the contract.'],
    };
  },
  cover(d) {
    return {
      title: 'Cover that pays by itself',
      parties: [
        [d.insurer, 'Pays if it happens'],
        [d.covered, 'Is covered'],
        ['Chainlink', 'Reports the number'],
      ],
      terms: [
        ['Payout', 'Sum insured', $(d.amount)],
        ['Cost', 'Premium', $(d.premium)],
        [
          'What sets it off',
          'Parametric trigger',
          `${U(d.thing)} ${d.op} ${num(d.limit)} ${d.unit}. Exactly ${num(d.limit)} doesn’t count`,
        ],
        ['How long', 'Policy period', `${say(d.lasts)} after the premium is paid`],
      ],
      keep: [
        [
          `${U(d.insurer)} ${s_(d.insurer, 'put')} in ${$(d.amount)}`,
          'The payout is locked up before anyone buys.',
          'fund',
        ],
        [`${U(d.covered)} ${s_(d.covered, 'pay')} the ${$(d.premium)}`, 'The cover starts.', 'buy'],
        [
          `Chainlink reports a number ${d.op} ${num(d.limit)}`,
          `The full ${$(d.amount)} is ready for ${L(d.covered)}. No claim form.`,
          'onReport',
        ],
        ['Money is ready', 'Each person takes their own out.', 'withdraw'],
      ],
      breaks: [
        [
          'The cover ends and nothing happened',
          `${U(d.insurer)} ${s_(d.insurer, 'take')} the payout back and ${s_(d.insurer, 'keep')} the premium.`,
          'finish',
        ],
        [
          `${U(d.covered)} never ${s_(d.covered, 'buy')} it`,
          `${U(d.insurer)} can take the money back at any time.`,
          'finish',
        ],
        ['No report arrives in time', 'Nothing is paid, even if it really happened.', 'onReport'],
      ],
      trust: [LINK(d), 'The number itself. It pays on the number, not on what anyone actually lost.'],
    };
  },
  delivery(d) {
    const h = d.heat;
    return {
      title: 'Payment on delivery',
      parties: [
        [d.buyer, 'Pays'],
        [d.seller, 'Ships it and gets paid'],
        ['Chainlink', h ? 'Reports the delivery and the sensor' : 'Reports the delivery'],
      ],
      terms: [
        ['Price', 'Consideration', $(d.amount)],
        ...(h
          ? [
              [
                'Temperature',
                'Quality adjustment',
                `${pct(h.rate)} off for each hour ${h.op} ${h.at}°, up to ${pct(h.max)}`,
              ],
            ]
          : []),
        ['Refund date', 'Long-stop date', `${say(d.refundAfter)} after the money goes in`],
      ],
      keep: [
        [`${U(d.buyer)} ${s_(d.buyer, 'put')} in ${$(d.amount)}`, 'The contract holds it.', 'fund'],
        [
          'Chainlink reports the delivery',
          `The money is ready for ${L(d.seller)}${h ? ', minus any temperature cut' : ''}.`,
          'onReport',
        ],
        ['Money is ready', 'Each person takes their own out.', 'withdraw'],
      ],
      breaks: [
        ...(h
          ? [
              [
                'The sensor counts bad hours',
                `Each one takes ${pct(h.rate)} off, and that part goes back to ${L(d.buyer)}. ${h.max < 10000 ? `${U(d.seller)} still ${get(d.seller)} at least ${pct(10000 - h.max)}, even if it’s all ruined.` : 'It can go all the way to zero.'}`,
                'onReport',
              ],
            ]
          : []),
        [
          'No delivery is reported by the refund date',
          `${U(d.buyer)} can take the full ${$(d.amount)} back.`,
          'refund',
        ],
      ],
      trust: [LINK(d), ...(h ? ['The sensor. Someone could keep it cooler than the goods.'] : [])],
    };
  },
  priced(d) {
    return {
      title: 'Priced in dollars, paid in ETH',
      parties: [
        [d.payer, 'Pays'],
        [d.payee, 'Gets paid'],
        ...(d.approver !== d.payer ? [[d.approver, 'Approves the work']] : []),
        ['Chainlink', 'Gives the price of ETH'],
      ],
      terms: [
        ['Price', 'Consideration', `${$(d.amount)}, paid in ETH`],
        ['When', 'Milestone', U(d.when)],
        ['Exchange rate', 'Reference price', 'Chainlink’s price at the moment it’s approved'],
        ['Locked up', 'Deposit', E(d.deposit)],
        ['Refund date', 'Long-stop date', `${say(d.refundAfter)} after the ETH goes in`],
      ],
      keep: [
        [`${U(d.payer)} ${s_(d.payer, 'lock')} up ${E(d.deposit)}`, 'The clock starts.', 'fund'],
        [
          `${U(d.approver)} ${s_(d.approver, 'approve')}`,
          `${U(d.payee)} ${get(d.payee)} ${$(d.amount)} worth of ETH, and the rest goes back to ${L(d.payer)}.`,
          'approve',
        ],
        ['ETH is ready', 'Each person takes their own out.', 'withdraw'],
      ],
      breaks: [
        [
          `${E(d.deposit)} falls below ${$(d.amount)}`,
          `${U(d.payee)} ${get(d.payee)} all of it, and the contract records what’s still unpaid. It can’t collect the difference.`,
          'approve',
        ],
        ['Chainlink’s price is over three hours old', 'Approving is refused until a fresh one arrives.', 'approve'],
        ['It isn’t approved by the refund date', `${U(d.payer)} can take all the ETH back.`, 'refund'],
      ],
      trust: [`${U(d.approver)}, to approve work that’s done.`, 'Chainlink, for the price.'],
    };
  },
  loan(d) {
    return {
      title: 'A loan against ETH',
      parties: [
        [d.borrower, 'Borrows'],
        [d.lender, 'Lends'],
        ['Chainlink', 'Gives the price of ETH'],
      ],
      terms: [
        ['Loan', 'Principal', $(d.amount)],
        [
          'Paid back',
          'Repayment amount',
          `${$(d.owes)}, so ${$(BigInt(d.owes) - BigInt(d.amount) || 0n).replace('$0', 'no')} ${BigInt(d.owes) === BigInt(d.amount) ? 'interest' : 'in interest'}`,
        ],
        ['Due', 'Maturity', `${say(d.within)} after the loan is made`],
        ['Locked up', 'Collateral', E(d.deposit)],
        ['Danger line', 'Liquidation threshold', `The ETH is worth less than ${$(d.floor)}`],
      ],
      keep: [
        [`${U(d.borrower)} ${s_(d.borrower, 'lock')} up ${E(d.deposit)}`, 'The contract holds it.', 'deposit'],
        [
          `${U(d.lender)} ${s_(d.lender, 'lend')} ${$(d.amount)}`,
          `It’s ready for ${L(d.borrower)}, and the clock starts.`,
          'lend',
        ],
        [
          `${U(d.borrower)} ${s_(d.borrower, 'pay')} back ${$(d.owes)}`,
          'All the ETH comes back. Late still works, if the lender hasn’t stepped in.',
          'repay',
        ],
        ['Money is ready', 'Each person takes their own out.', 'withdraw'],
      ],
      breaks: [
        [
          'It’s late',
          `${U(d.lender)} can take ${$(d.owes)} worth of the ETH. Anything left goes back to ${L(d.borrower)}.`,
          'takeDeposit',
        ],
        [
          `The ETH falls below ${$(d.floor)}`,
          `${U(d.lender)} can do the same, even before it’s due. There’s no warning.`,
          'takeDeposit',
        ],
        [
          `The ETH falls below ${$(d.owes)}`,
          `${U(d.lender)} ${get(d.lender)} all of it and still ${s_(d.lender, 'lose')} money.`,
          'takeDeposit',
        ],
        ['The lender never pays', `${U(d.borrower)} can call it off and take the ETH back.`, 'cancel'],
      ],
      trust: [
        'Chainlink, for the price. If it goes quiet, the lender has to wait, and the borrower can still pay back.',
      ],
    };
  },
  pool(d) {
    return {
      title: 'A pool people trade with',
      parties: [
        [d.owner, 'Opens it and earns the fees'],
        ['Anyone', 'Can trade'],
      ],
      terms: [
        ['Starts with', 'Initial liquidity', `${E(d.coins)} and ${$(d.dollars)}`],
        [
          'Starting price',
          'Opening price',
          `${cents2((BigInt(d.dollars) * 10n ** 18n) / BigInt(d.coins))} for each ETH`,
        ],
        ['Fee', 'Swap fee', `${pct(d.fee)} of each trade`],
        ['How the price moves', 'Constant product formula', 'ETH in the pool × dollars in the pool never goes down'],
      ],
      keep: [
        [`${U(d.owner)} ${s_(d.owner, 'open')} the pool`, 'Both sides go in together.', 'open'],
        ['Someone buys ETH', 'Dollars go in, ETH comes out, and the price goes up.', 'buyEth'],
        ['Someone sells ETH', 'ETH goes in, dollars come out, and the price goes down.', 'sellEth'],
        [
          `${U(d.owner)} ${s_(d.owner, 'close')} it`,
          `${U(d.owner)} ${get(d.owner)} everything left, fees included.`,
          'close',
        ],
      ],
      breaks: [
        [
          'Someone trades ahead of you',
          'If the price passes the limit you set, your trade is refused. With no limit, you just get less.',
          'buyEth',
        ],
        [
          'The price elsewhere moves',
          `Traders take the cheap side until the pool catches up. ${U(d.owner)} can end up with less than if ${d.owner === 'You' ? 'you’d' : 'they’d'} just kept both. Traders call that impermanent loss.`,
          'quote',
        ],
      ],
      trust: [`${U(d.owner)}, to keep it open. ${d.owner === 'You' ? 'You' : 'They'} can close it at any time.`],
    };
  },
  tickets(d) {
    const c = 'cut' in d,
      k = 'cap' in d;
    return {
      title: d.title,
      parties: [
        [d.seller, 'Sells them'],
        ...(c ? [[d.maker, `Gets ${pct(d.cut)} of resales`]] : []),
        ['Anyone', 'Can buy and resell'],
      ],
      terms: [
        ['How many', 'Supply', whole(d.count)],
        ['Price', 'Primary sale price', $(d.price)],
        ['Resale cut', 'Royalty', c ? `${pct(d.cut)} to ${L(d.maker)}` : 'None'],
        ['Resale limit', 'Price ceiling', k ? $(d.cap) : 'None'],
      ],
      keep: [
        ['Someone buys one', `They own a numbered ticket, and ${$(d.price)} is ready for ${L(d.seller)}.`, 'buy'],
        ['An owner puts it up for resale', k ? `At ${$(d.cap)} or less.` : 'At any price.', 'resell'],
        [
          'Someone buys the resale',
          `The ticket changes hands and the money is divided${c ? `, ${pct(d.cut)} to ${L(d.maker)}` : ''}.`,
          'buyResale',
        ],
        ['Money is ready', 'Each person takes their own out.', 'withdraw'],
      ],
      breaks: [
        ...(k ? [[`Someone asks more than ${$(d.cap)}`, 'Refused.', 'resell']] : []),
        [
          'Two people deal in cash on the side',
          'The contract can’t see that. It only stops the ticket from moving any other way.',
          'buyResale',
        ],
        [
          'The show is cancelled',
          `There are no refunds in this contract. ${U(d.seller)} already ${V(d.seller, 'has', 'have')} the money.`,
          'buy',
        ],
      ],
      trust: [`${U(d.seller)}, to put on the show and honor the tickets.`],
    };
  },
  coin(d) {
    const f = d.friends;
    return {
      title: `${d.title} (${d.symbol})`,
      parties: [
        [d.owner, f ? 'Gets the rest' : 'Gets all of them'],
        ...(f ? [[list(f), `Can each claim ${whole(d.each)}`]] : []),
      ],
      terms: [
        ['How many', 'Fixed supply', `${whole(d.supply)}, and never more`],
        ...(f
          ? [
              ['Set aside', 'Airdrop', `${whole(d.each * f.length)} for ${f.length} people`],
              ['Time to claim', 'Claim window', say(d.within)],
            ]
          : []),
        ['Standard', 'Token standard', 'ERC-20, so wallets understand it'],
      ],
      keep: [
        ...(f ? [['Someone on the list claims in time', `They get ${whole(d.each)} ${d.symbol}, once.`, 'claim']] : []),
        ['Someone sends coins', 'They move right away.', 'transfer'],
        ['Someone lets another person spend theirs', 'Up to the amount they set, until they change it.', 'approve'],
        ['That person spends them', 'The limit goes down by the same amount.', 'transferFrom'],
      ],
      breaks: [
        ...(f ? [['Someone doesn’t claim in time', `${U(d.owner)} can take what’s left.`, 'sweep']] : []),
        ['Coins go to the wrong address', 'They’re gone. Nobody can reverse it.', 'transfer'],
      ],
      trust: [`${U(d.owner)}, who starts with ${f ? 'most of ' : ''}the coins and can sell them at any time.`],
    };
  },
  club(d) {
    return {
      title: 'A group fund',
      parties: [[list(d.members), 'Put money in and vote']],
      terms: [
        ['Votes', 'Voting power', 'By money put in, not by person'],
        ['To pass', 'Voting threshold', `More than ${pct(d.need)} of the money. Exactly ${pct(d.need)} isn’t enough`],
        ['Time to vote', 'Voting period', say(d.within)],
        ['Leaving', 'Withdrawal right', d.leave ? 'Any time no vote is open, with your share' : 'Not allowed'],
      ],
      keep: [
        ['Someone puts money in', 'Their share of the votes grows.', 'putIn'],
        ['Someone suggests a payment', 'The vote opens. Only one at a time.', 'suggest'],
        ['Enough of the money says yes', 'It passes right then, without waiting for the deadline.', 'voteYes'],
        ['Money is ready', 'Whoever was chosen takes it out.', 'withdraw'],
      ],
      breaks: [
        ['The vote runs out of time', 'It fails, and nothing is paid.', 'closeVote'],
        ...(d.leave
          ? [['Someone leaves', 'They take their part of what’s in the fund now, not what they first put in.', 'leave']]
          : []),
        ['One person put in most of the money', 'They can decide everything alone.', 'voteYes'],
        ['The fund is spent to zero', 'Nobody can add more. You’d start a new one.', 'putIn'],
      ],
      trust: ['Each other. A member can hold things up by opening vote after vote.'],
    };
  },
  wallet(d) {
    const g = d.guards.length,
      w = d.wait;
    return {
      title: 'A wallet with limits',
      parties: [
        [d.owner, 'Controls it'],
        [
          list(d.guards),
          g === 1
            ? 'Has to agree to bigger payments'
            : `Help. ${d.need} ${d.need === 1 ? 'has' : 'have'} to agree to bigger payments`,
        ],
      ],
      terms: [
        ['Everyday spending', 'Daily limit', $(d.daily)],
        ['Bigger payments', 'Co-signing', `${d.need} of ${g}`],
        ['Lost key', 'Recovery', w ? `${d.need} of ${g} can name a new owner, after ${say(w)}` : 'None'],
      ],
      keep: [
        ['Money goes in', 'From anyone.', 'putIn'],
        [`${U(d.owner)} ${s_(d.owner, 'spend')} within the limit`, 'It goes straight out.', 'spend'],
        [`${U(d.owner)} ${s_(d.owner, 'ask')} for more`, 'It waits for the helpers.', 'ask'],
        ['Enough helpers agree', 'It’s sent right away.', 'agree'],
      ],
      breaks: [
        [
          `A thief gets ${their(d.owner)} key`,
          `They can take up to ${$(d.daily)} a day until someone stops them.`,
          'spend',
        ],
        ...(w
          ? [
              [
                'The key is lost',
                `${d.need} of the helpers name${d.need === 1 ? 's' : ''} a new owner, and ${say(w)} later the wallet changes hands.`,
                'replace',
              ],
              [
                'The helpers try to take it',
                `${U(d.owner)} can say no within ${say(w)}. If ${d.owner === 'You' ? 'you don’t' : 'they don’t'} notice, it’s gone.`,
                'stopReplace',
              ],
              ['The wait is over', 'Anyone can finish the handover. The old key stops working.', 'finishReplace'],
            ]
          : [['The key is lost', 'The money is stuck for good. There’s no way to replace it in this deal.', 'spend']]),
      ],
      trust: ['The helpers, not to work together against you.'.replace('you', L(d.owner))],
    };
  },
};
export const sheet = d => T[d.kind](d);
export const text = (s, foot) =>
  [
    s.title.toUpperCase(),
    '',
    'WHO',
    ...s.parties.map(([w, r]) => `${up(w)}: ${r}`),
    '',
    'TERMS',
    ...s.terms.map(([a, b, c]) => `${a} (${b}): ${c}`),
    '',
    'WHAT FULFILLS IT',
    ...s.keep.map(([a, b]) => `- ${a}. ${b}`),
    '',
    'WHAT BREAKS IT',
    ...s.breaks.map(([a, b]) => `- ${a}. ${b}`),
    '',
    'WHO YOU’RE TRUSTING',
    ...s.trust.map(x => '- ' + x),
    '',
    foot,
  ].join('\n');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const FOOT =
  'A plain-English summary of what the code does, made by aiAI. The code is what runs. It isn’t audited, and this isn’t legal advice.';
export function html(s) {
  const lever = ([a, b, fn]) =>
    `<li><div><b>${esc(a)}</b><p>${esc(b)}</p></div><button type="button" data-fn="${fn}" aria-label="Show the code for: ${esc(a)}">Show the code</button></li>`;
  return `<div class="ts"><h3 class="tt">${esc(s.title)}</h3><h4>Who’s in it</h4><dl class="who">${s.parties.map(([w, r]) => `<div><dt>${esc(up(w))}</dt><dd>${esc(r)}</dd></div>`).join('')}</dl><h4>The terms</h4><dl class="rows">${s.terms.map(([a, b, c]) => `<div><dt>${esc(a)}<small>${esc(b)}</small></dt><dd>${esc(c)}</dd></div>`).join('')}</dl><div class="lev"><section class="kp"><h4>What fulfills it</h4><ul>${s.keep.map(lever).join('')}</ul></section><section class="br"><h4>What breaks or changes it</h4><ul>${s.breaks.map(lever).join('')}</ul></section></div><h4>Who you’re trusting</h4><ul class="tr">${s.trust.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p class="ft">${FOOT}</p></div>`;
}
// Print, copy, and jump to the code. show(fn) belongs to the page.
export function wire(box, { get, show }) {
  box.innerHTML =
    '<div class="tsbar"><button type="button" data-ts="print">Print or save as PDF</button><button type="button" data-ts="copy">Copy as text</button></div><div class="tsin"></div>';
  box.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.fn) return show(b.dataset.fn);
    if (b.dataset.ts === 'copy') {
      try {
        await navigator.clipboard.writeText(text(get(), FOOT));
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Couldn’t copy here';
      }
      setTimeout(() => {
        b.textContent = 'Copy as text';
      }, 1600);
    } else {
      const p = document.createElement('div');
      p.id = 'printout';
      p.innerHTML = html(get());
      document.body.append(p);
      document.body.classList.add('pr');
      const done = () => {
        p.remove();
        document.body.classList.remove('pr');
      };
      addEventListener('afterprint', done, { once: true });
      print();
      setTimeout(done, 60000);
    }
  };
  return () => {
    box.querySelector('.tsin').innerHTML = html(get());
  };
}
