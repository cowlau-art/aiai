// The term sheet: the whole deal in plain words, with the levers that fulfill it or break it. Each lever names the function
// behind it, and test/terms.test.js checks that every function people can press is explained here.
//
// This file has the sheets for the simple deals and draws them all. The other kinds bring their own, in kinds/.
import { KINDS } from './kinds.js';
import { reserve } from './project.js';
import { capitalize, does, joinNames, lowerYou, sayPercent, verb } from './shared.js';
import { totalOf } from './simulate.js';
import { sayDuration, sayMoney } from './units.js';

const NEVER_FUNDED = ['The money never goes in', 'Nothing starts, and the contract can’t make anyone pay.', 'fund'];
const stepTerms = (milestones, money) =>
  milestones.map(({ amount, when }, i) => [`Step ${i + 1}`, 'Milestone', `${money(amount)} when ${when}`]);
const notApproved = payer => [
  'A step isn’t approved by the refund date',
  `${capitalize(payer)} can take back everything that wasn’t approved. Steps already paid stay paid.`,
  'refund',
];

function escrow(deal) {
  const { payer, payee, approver, milestones, refundAfter } = deal;
  const money = amount => sayMoney(amount, deal.asset);
  const total = money(totalOf(deal));
  return {
    title: `${does(payer, 'pay')} ${lowerYou(payee)} when the work is approved`,
    parties: [[payer, 'Pays'], [payee, 'Gets paid'], ...(approver !== payer ? [[approver, 'Approves the work']] : [])],
    terms: [
      ['Total', 'Consideration', total],
      ...stepTerms(milestones, money),
      ['Who approves', 'Acceptance', capitalize(approver)],
      ['Refund date', 'Long-stop date', `${sayDuration(refundAfter)} after the money goes in`],
    ],
    keep: [
      [`${does(payer, 'put')} in the full ${total}`, 'The contract holds it, and the clock starts.', 'fund'],
      [
        `${does(approver, 'approve')} a step before the refund date`,
        `That step’s money goes to ${lowerYou(payee)} right away. It can’t be taken back.`,
        'approve',
      ],
    ],
    breaks: [notApproved(payer), NEVER_FUNDED],
    trust: [
      `${capitalize(approver)}, to approve work that’s done. The contract can’t check the work, and there’s no appeal.`,
    ],
  };
}

// An escrow with bigger clauses. Each clause adds its own rows, so the lists are filled in order.
function project(deal) {
  const { payer, payee, approver, milestones, refundAfter } = deal;
  const { votes, late, hold, weather, cost, judge } = deal;
  const money = amount => sayMoney(amount, deal.asset);
  const total = money(totalOf(deal));
  const voters = votes && `${votes.need} of ${joinNames(votes.who)}`;
  const movesBack = weather ? ' Bad weather days move this back.' : '';

  const parties = [
    [payer, 'Pays'],
    [payee, 'Does the work and gets paid'],
  ];
  if (votes)
    parties.push([
      joinNames(votes.who),
      `Vote on each step. ${votes.need} ${votes.need === 1 ? 'has' : 'have'} to say yes`,
    ]);
  else if (approver !== payer) parties.push([approver, 'Approves the work']);
  if (judge) parties.push([judge, 'Decides arguments']);
  if (weather || cost) parties.push(['Chainlink', 'Reports facts from outside']);

  const spare = cost && money(milestones.reduce((sum, { amount }) => sum + reserve(deal, amount), 0n));
  const terms = [
    [
      'Total locked up',
      'Consideration',
      cost ? `${total}, including ${spare} in case ${cost.thing} gets more expensive` : total,
    ],
    ...stepTerms(milestones, money),
    ['Who approves', 'Acceptance', voters || capitalize(approver)],
    ['Refund date', 'Long-stop date', `${sayDuration(refundAfter)} after the money goes in.${movesBack}`],
  ];
  if (late)
    terms.push([
      'Late work',
      'Liquidated damages',
      `${sayPercent(late.rate)} off for every ${late.every.unit} started after ${sayDuration(late.after)}, up to ${sayPercent(late.max)}.${movesBack}`,
    ]);
  if (weather) terms.push(['Bad weather', 'Extension of time', `One extra day for each bad day, up to ${weather.max}`]);
  if (cost)
    terms.push([
      'Rising costs',
      'Price escalation',
      `If ${cost.thing} rises more than ${sayPercent(cost.over)}, the part above that is added, up to ${sayPercent(cost.max)} of each payment`,
    ]);
  if (hold)
    terms.push([
      'Held back',
      'Retention',
      `${sayPercent(hold.part)} of each payment, for ${sayDuration(hold.for)} after it’s approved`,
    ]);
  if (judge)
    terms.push(['Arguments', 'Dispute resolution', `${does(judge, 'decide')}. Each side can call for it once`]);

  const keep = [
    [`${does(payer, 'put')} in the full ${total}`, 'The contract holds it, and the clock starts.', 'fund'],
    [
      `${votes ? `${voters} say yes to` : does(approver, 'approve')} a step before the refund date`,
      `That step’s money is ready for ${lowerYou(payee)}${hold ? `, except the ${sayPercent(hold.part)} held back` : ''}.`,
      'approve',
    ],
  ];
  if (hold)
    keep.push([
      `${sayDuration(hold.for)} pass${hold.for.n === 1 ? 'es' : ''} after a step is approved`,
      `${capitalize(payee)} can have the held-back part too.`,
      'releaseHeld',
    ]);
  keep.push(['Money is ready', 'Each person takes their own out, whenever they like.', 'withdraw']);

  const breaks = [];
  if (late)
    breaks.push([
      'The work is approved late',
      `The payment shrinks by ${sayPercent(late.rate)} a ${late.every.unit}, down to ${sayPercent(10000 - late.max)} of what it was. ${does(payer, 'get')} the difference back.`,
      'approve',
    ]);
  breaks.push(notApproved(payer));
  if (judge)
    breaks.push(
      [
        'Either side starts an argument',
        `Everything stops. ${capitalize(judge)} ${judge === 'You' ? 'have' : 'has'} 30 days to split what’s still in the contract, and that ends the deal.`,
        'freeze',
      ],
      [
        does(judge, 'rule'),
        `${does(payee, 'get')} the amount ${lowerYou(judge)} ${verb(judge, 'pick')}, and ${lowerYou(payer)} ${verb(payer, 'get')} the rest. Money already released isn’t touched.`,
        'rule',
      ],
      [
        `${capitalize(judge)} never ${verb(judge, 'answer')}`,
        'After 30 days anyone can restart the deal. The refund date doesn’t move.',
        'unfreeze',
      ],
    );
  if (weather || cost) {
    const causes = [weather && 'The weather turns bad', cost && `${cost.thing} gets expensive`];
    const effects = [weather && 'moves the dates', cost && 'adds the extra to the next payment'];
    breaks.push([
      causes.filter(Boolean).join(', or '),
      `Chainlink reports it, and the contract ${effects.filter(Boolean).join(' or ')}.`,
      'onReport',
    ]);
  }

  const trust = [
    `${votes ? 'The voters' : capitalize(approver)}, to approve work that’s done.`,
    judge
      ? `${capitalize(judge)}, to be fair. There’s no appeal.`
      : 'The refund date, if people disagree. There’s no judge in this deal.',
  ];
  if (weather || cost)
    trust.push(
      'Chainlink, for getting the facts right. If the source it reads is wrong, the contract acts on it anyway.',
    );

  return {
    title: `${does(payer, 'pay')} ${lowerYou(payee)} as the work is approved`,
    parties,
    terms,
    keep,
    breaks,
    trust,
  };
}

function installments(deal) {
  const { payer, payee, every, count, cancel } = deal;
  const total = sayMoney(totalOf(deal), deal.asset);
  const schedule =
    count === 1
      ? `Once, after ${sayDuration(every)}`
      : `Every ${every.n === 1 ? every.unit : sayDuration(every)}, ${count} times`;
  return {
    title: `${does(payer, 'pay')} ${lowerYou(payee)} ${count === 1 ? 'later' : 'on a schedule'}`,
    parties: [
      [payer, 'Pays'],
      [payee, 'Gets paid'],
    ],
    terms: [
      ['Total locked up', 'Consideration', total],
      ['Each payment', 'Installment', sayMoney(deal.amount, deal.asset)],
      ['How often', 'Payment schedule', schedule],
      [
        'Stopping early',
        'Termination for convenience',
        cancel ? `${capitalize(payer)} can, at any time` : 'Not allowed',
      ],
    ],
    keep: [
      [
        `${does(payer, 'put')} in the full ${total}`,
        'The contract holds all of it, so no payment depends on anyone’s goodwill.',
        'fund',
      ],
      ['A payment date passes', `${capitalize(payee)} can collect it. Nobody has to approve.`, 'claim'],
    ],
    breaks: [
      ...(cancel
        ? [[does(payer, 'cancel'), `${does(payee, 'keep')} every payment already due. The rest goes back.`, 'cancel']]
        : []),
      NEVER_FUNDED,
    ],
    trust: [
      cancel
        ? `${capitalize(payer)}, not to cancel on a whim.`
        : `Nobody. But if the work stops, ${lowerYou(payer)} can’t stop the payments.`,
    ],
  };
}

function vesting(deal) {
  const { payer, payee, over, cliff, cancel } = deal;
  const total = sayMoney(deal.total, deal.asset);
  return {
    title: 'Earned over time',
    parties: [
      [payer, 'Grants it'],
      [payee, 'Earns it'],
    ],
    terms: [
      ['Total', 'Grant', total],
      ['Earned over', 'Vesting period', `${sayDuration(over)}, a little every second`],
      ['First date', 'Cliff', cliff ? `Nothing for ${sayDuration(cliff)}, then everything earned so far` : 'None'],
      ['Stopping early', 'Termination', cancel ? `${capitalize(payer)} can, at any time` : 'Not allowed'],
    ],
    keep: [
      [`${does(payer, 'put')} in the full ${total}`, 'The clock starts.', 'fund'],
      [
        cliff ? 'The cliff passes' : 'Time passes',
        `${capitalize(payee)} can take out whatever is earned so far.`,
        'claim',
      ],
    ],
    breaks: [
      ...(cancel
        ? [
            [
              does(payer, 'cancel'),
              `${does(payee, 'keep')} what’s earned.${cliff ? ' Before the cliff, that’s nothing.' : ''} The rest goes back.`,
              'cancel',
            ],
          ]
        : []),
      ['The money never goes in', 'Nothing starts.', 'fund'],
    ],
    trust: [
      cancel
        ? `${capitalize(payer)}, not to cancel right before the cliff or a big date.`
        : `Nobody. But it keeps paying even if ${lowerYou(payee)} ${verb(payee, 'leave')}.`,
    ],
  };
}

function split({ shares, asset }) {
  const allShares = shares.reduce((sum, { share }) => sum + share, 0);
  return {
    title: 'Every payment, split',
    parties: shares.map(({ to, share }) => [
      to,
      allShares === 10000 ? `Gets ${sayPercent(share)}` : `Gets 1 part in ${allShares}`,
    ]),
    terms: [
      ['What’s shared', 'Revenue share', 'Everything ever sent to the contract'],
      ['Currency', 'Currency', asset === 'eth' ? 'ETH' : 'Digital dollars (USDC)'],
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
}

const SIMPLE_SHEETS = { escrow, project, installments, vesting, split };
// { title, parties: [who, role], terms: [name, legal name, value], keep and breaks: [what, then what, function], trust }
export const sheet = deal => (KINDS[deal.kind]?.sheet || SIMPLE_SHEETS[deal.kind])(deal);

// ---- as text, and on the page
export const FOOT =
  'A plain-English summary of what the code does, made by aiAI. The code is what runs. It isn’t audited, and this isn’t legal advice.';

export function text(sheet) {
  const lever = ([what, then]) => `- ${what}. ${then}`;
  return [
    sheet.title.toUpperCase(),
    '',
    'WHO',
    ...sheet.parties.map(([who, role]) => `${capitalize(who)}: ${role}`),
    '',
    'TERMS',
    ...sheet.terms.map(([name, legalName, value]) => `${name} (${legalName}): ${value}`),
    '',
    'WHAT FULFILLS IT',
    ...sheet.keep.map(lever),
    '',
    'WHAT BREAKS IT',
    ...sheet.breaks.map(lever),
    '',
    'WHO YOU’RE TRUSTING',
    ...sheet.trust.map(item => '- ' + item),
    '',
    FOOT,
  ].join('\n');
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escape = text => String(text).replace(/[&<>"]/g, character => ENTITIES[character]);

export function html(sheet) {
  const party = ([who, role]) => `<div><dt>${escape(capitalize(who))}</dt><dd>${escape(role)}</dd></div>`;
  const term = ([name, legalName, value]) =>
    `<div><dt>${escape(name)}<small>${escape(legalName)}</small></dt><dd>${escape(value)}</dd></div>`;
  const lever = ([what, then, fn]) =>
    `<li><div><b>${escape(what)}</b><p>${escape(then)}</p></div><button type="button" data-fn="${fn}" aria-label="Show the code for: ${escape(what)}">Show the code</button></li>`;
  return [
    '<div class="term-sheet">',
    `<h3>${escape(sheet.title)}</h3>`,
    `<h4>Who’s in it</h4><dl>${sheet.parties.map(party).join('')}</dl>`,
    `<h4>The terms</h4><dl>${sheet.terms.map(term).join('')}</dl>`,
    '<div class="levers">',
    `<section class="keeps"><h4>What fulfills it</h4><ul>${sheet.keep.map(lever).join('')}</ul></section>`,
    `<section class="breaks"><h4>What breaks or changes it</h4><ul>${sheet.breaks.map(lever).join('')}</ul></section>`,
    '</div>',
    `<h4>Who you’re trusting</h4><ul class="trust">${sheet.trust.map(item => `<li>${escape(item)}</li>`).join('')}</ul>`,
    `<p class="foot">${FOOT}</p>`,
    '</div>',
  ].join('');
}

function printSheet(sheet) {
  const printout = document.createElement('div');
  printout.id = 'printout';
  printout.innerHTML = html(sheet);
  document.body.append(printout);
  document.body.classList.add('printing');
  const cleanUp = () => {
    printout.remove();
    document.body.classList.remove('printing');
  };
  addEventListener('afterprint', cleanUp, { once: true });
  print();
  setTimeout(cleanUp, 60000); // in case the browser never says it finished
}

async function copySheet(sheet, button) {
  try {
    await navigator.clipboard.writeText(text(sheet));
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Couldn’t copy here';
  }
  setTimeout(() => {
    button.textContent = 'Copy as text';
  }, 1600);
}

// Puts a sheet and its buttons in a box. `get` returns the current sheet and `show` jumps to a function in the code.
// Returns a function that redraws it.
export function wire(box, { get, show }) {
  box.innerHTML =
    '<div class="sheet-buttons"><button type="button" data-do="print">Print or save as PDF</button><button type="button" data-do="copy">Copy as text</button></div><div class="sheet-page"></div>';
  box.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.fn) show(button.dataset.fn);
    else if (button.dataset.do === 'copy') copySheet(get(), button);
    else printSheet(get());
  };
  return () => {
    box.querySelector('.sheet-page').innerHTML = html(get());
  };
}
