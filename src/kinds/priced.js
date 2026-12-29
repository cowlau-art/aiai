// A payment priced in dollars and paid in ETH, at whatever Chainlink says ETH is worth when the work is approved.
import {
  DUR,
  MONEY,
  NAME,
  about,
  capitalize,
  cents2,
  does,
  lowerYou,
  parseDollars,
  parseEther,
  person,
  sameName,
  sayDollars,
  sayEther,
  verb,
} from '../shared.js';
import { parseDuration, sayDuration, seconds } from '../units.js';
import { contract, moneyConstant, timeConstant } from './contract.js';
import { DAY_JUMP, HOUR_JUMP, accept, books, dollarsFor, etherFor, jumpBy, refuse, smaller } from './simulator.js';

const says = {
  who: {
    type: 'pay',
    re: `(${NAME}) pays? (${NAME}) (${MONEY}) in ETH when ([a-z][^.;$%]{2,90})`,
    read: ([, payer, payee, amount, when]) => ({
      payer: person(payer),
      payee: person(payee),
      amount: parseDollars(amount),
      when: when.trim(),
    }),
  },
  ok: { type: 'approver', re: `(${NAME}) approves?`, read: ([, approver]) => ({ approver: person(approver) }) },
  leaves: {
    re: `(${NAME}) leaves? (${MONEY})`,
    read: ([, left, deposit]) => ({ left: person(left), deposit: parseEther(deposit) }),
    ask: ({ payer }) => [
      `How much ETH does ${lowerYou(payer)} lock up? Leave some extra in case the price of ETH falls.`,
      [`${does(payer, 'leave')} 1 ETH`, `${does(payer, 'leave')} 2 ETH`],
    ],
  },
  back: {
    type: 'refund',
    re: `Refund (${NAME}) after (${DUR})`,
    read: ([, refundTo, after]) => ({ refundTo: person(refundTo), refundAfter: parseDuration(after) }),
    ask: ({ payer }) => [
      'What if it’s never approved?',
      [`Refund ${lowerYou(payer)} after 30 days`, `Refund ${lowerYou(payer)} after 90 days`],
    ],
  },
};

function check(deal) {
  deal.approver ??= deal.payer;
  const { payer, payee, left, refundTo, refundAfter } = deal;
  return [
    sameName(payer, payee) && 'The payer and the person being paid are the same.',
    !sameName(left, payer) && 'The payer has to be the one who leaves the ETH.',
    !sameName(refundTo, payer) && `A refund goes back to whoever paid, which is ${lowerYou(payer)}.`,
    seconds(refundAfter) < 1 && 'The refund date has to be later.',
  ].filter(Boolean);
}

const notes = () => [
  'If ETH falls so far that the deposit can’t cover the price, the whole deposit is paid and the rest stays unpaid.',
];

const restate = ({ payer, payee, amount, when, approver, deposit, refundAfter }) =>
  `${does(payer, 'pay')} ${lowerYou(payee)} ${sayDollars(amount)} in ETH when ${when}. ${does(approver, 'approve')}. ${does(payer, 'leave')} ${sayEther(deposit)}. Refund ${lowerYou(payer)} after ${sayDuration(refundAfter)}.`;

const code = (deal, header) =>
  contract('PricedPayment', {
    ...header,
    uses: ['price', 'owedEth'],
    constants: [
      moneyConstant('DOLLARS', deal.amount),
      ['DEPOSIT', deal.deposit, sayEther(deal.deposit)],
      timeConstant('REFUND_AFTER', deal.refundAfter),
    ],
    people: [
      ['payer', deal.payer],
      ['payee', deal.payee],
      ['approver', deal.approver],
    ],
    state: `
    uint256 public fundedAt;
    bool public settled;
    uint256 public unpaid; // dollars the deposit couldn't cover
`,
    body: `
    // The deposit is a fixed amount of ETH. What it's worth keeps changing.
    function fund() external payable {
        require(msg.sender == payer, "only payer");
        require(fundedAt == 0, "already funded");
        require(msg.value == DEPOSIT, "wrong amount");
        fundedAt = block.timestamp;
    }

    // When: ${header.clean(deal.when)}
    function approve() external {
        require(msg.sender == approver, "only approver");
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp < fundedAt + REFUND_AFTER, "too late");
        uint256 price = _price();
        uint256 needed = (DOLLARS * 1e20) / price; // dollars have 6 decimals, the price 8 and ETH 18
        uint256 paid = needed < DEPOSIT ? needed : DEPOSIT;
        settled = true;
        if (needed > DEPOSIT) unpaid = DOLLARS - (DEPOSIT * price) / 1e20;
        owedEth[payee] += paid;
        owedEth[payer] += DEPOSIT - paid;
    }

    function refund() external {
        require(msg.sender == payer, "only payer");
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp >= fundedAt + REFUND_AFTER, "too early");
        settled = true;
        owedEth[payer] += DEPOSIT;
    }
`,
  });

function simulate({ payer, payee, approver, when, refundAfter, ...deal }) {
  const amount = BigInt(deal.amount);
  const deposit = BigInt(deal.deposit);
  const sim = books([...new Set([payer, payee, approver])]);
  const { S: state, functions } = sim;
  Object.assign(state, { fundedAt: null, settled: false, unpaid: 0n, outcome: '' });
  const refundDate = () => state.fundedAt + seconds(refundAfter);

  functions.fund = (who, value) => {
    if (who !== payer) return refuse('only payer');
    if (state.fundedAt !== null) return refuse('already funded');
    if (value !== deposit) return refuse('wrong amount');
    state.fundedAt = state.now;
    sim.takeEth(who, deposit);
    return accept(`${capitalize(who)} locked up ${sayEther(deposit)}.`);
  };
  functions.approve = who => {
    if (who !== approver) return refuse('only approver');
    if (state.fundedAt === null) return refuse('not funded');
    if (state.settled) return refuse('already settled');
    if (state.now >= refundDate()) return refuse('too late');
    const problem = sim.priceProblem();
    if (problem) return refuse(problem);
    const needed = etherFor(amount, state.price);
    const paid = smaller(needed, deposit);
    state.settled = true;
    if (needed > deposit) state.unpaid = amount - dollarsFor(deposit, state.price);
    sim.oweEth(payee, paid);
    sim.oweEth(payer, deposit - paid);
    const shortfall = state.unpaid ? ` The deposit fell ${cents2(state.unpaid)} short.` : '';
    // The price has 8 decimals and dollars have 6.
    state.outcome = `Paid ${about(paid)} at ${cents2(state.price / 100n)} for each ETH.${shortfall}`;
    return accept(state.outcome, { branches: { 'needed > DEPOSIT': needed > deposit } });
  };
  functions.refund = who => {
    if (who !== payer) return refuse('only payer');
    if (state.fundedAt === null) return refuse('not funded');
    if (state.settled) return refuse('already settled');
    if (state.now < refundDate()) return refuse('too early');
    state.settled = true;
    state.outcome = 'Refunded.';
    sim.oweEth(who, deposit);
    return accept(`${sayEther(deposit)} goes back to ${lowerYou(who)}.`);
  };

  sim.moves = () => [
    { who: payer, label: `Lock up ${sayEther(deposit)}`, fn: 'fund', value: deposit },
    { who: approver, label: `Approve: ${when}`, fn: 'approve' },
    { who: payer, label: 'Take the refund', fn: 'refund' },
    sim.withdrawMove(payer),
    sim.withdrawMove(payee),
    { who: 'A stranger', label: 'Try to approve it', fn: 'approve' },
  ];
  sim.views = () => [
    ['settled', [], state.settled],
    ['unpaid', [], state.unpaid],
  ];
  const status = () => {
    if (state.outcome) return state.outcome;
    if (state.fundedAt === null) return 'Waiting for the ETH.';
    const worth = state.price ? cents2(dollarsFor(deposit, state.price)) : '?';
    return `Worth ${worth} now. ${cents2(amount)} is owed when it’s approved.`;
  };
  sim.lines = () => [status()];
  sim.flow = [
    ['ETH goes in', sayEther(deposit), 'fund'],
    [does(approver, 'approve'), when, 'approve'],
    ['Chainlink gives the price', 'dollars for each ETH', 'approve'],
    [`${does(payee, 'get')} ${sayDollars(amount)} worth`, 'the rest goes back', 'approve'],
  ];
  sim.side = [['Refund date passes', `${lowerYou(payer)} ${verb(payer, 'take')} it all back`, 'refund']];
  sim.jumps = [HOUR_JUMP, DAY_JUMP, jumpBy(refundAfter)];
  return sim;
}

function sheet({ payer, payee, approver, when, refundAfter, ...deal }) {
  const amount = sayDollars(deal.amount);
  const deposit = sayEther(deal.deposit);
  return {
    title: 'Priced in dollars, paid in ETH',
    parties: [
      [payer, 'Pays'],
      [payee, 'Gets paid'],
      ...(approver !== payer ? [[approver, 'Approves the work']] : []),
      ['Chainlink', 'Gives the price of ETH'],
    ],
    terms: [
      ['Price', 'Consideration', `${amount}, paid in ETH`],
      ['When', 'Milestone', capitalize(when)],
      ['Exchange rate', 'Reference price', 'Chainlink’s price at the moment it’s approved'],
      ['Locked up', 'Deposit', deposit],
      ['Refund date', 'Long-stop date', `${sayDuration(refundAfter)} after the ETH goes in`],
    ],
    keep: [
      [`${does(payer, 'lock')} up ${deposit}`, 'The clock starts.', 'fund'],
      [
        does(approver, 'approve'),
        `${does(payee, 'get')} ${amount} worth of ETH, and the rest goes back to ${lowerYou(payer)}.`,
        'approve',
      ],
      ['ETH is ready', 'Each person takes their own out.', 'withdraw'],
    ],
    breaks: [
      [
        `${deposit} falls below ${amount}`,
        `${does(payee, 'get')} all of it, and the contract records what’s still unpaid. It can’t collect the difference.`,
        'approve',
      ],
      ['Chainlink’s price is over three hours old', 'Approving is refused until a fresh one arrives.', 'approve'],
      ['It isn’t approved by the refund date', `${capitalize(payer)} can take all the ETH back.`, 'refund'],
    ],
    trust: [`${capitalize(approver)}, to approve work that’s done.`, 'Chainlink, for the price.'],
  };
}

function random(dice) {
  const payer = dice.pick(['Ben', 'You']);
  return {
    payer,
    payee: 'Ana',
    amount: dice.cash(),
    when: dice.pick(['the site is live', 'the logo is done']),
    approver: dice.pick([payer, 'Cara', 'Ana']),
    left: payer,
    deposit: dice.coins(),
    refundTo: payer,
    refundAfter: dice.days(20),
  };
}

export const priced = {
  id: 'priced',
  oracle: 'price',
  says,
  check,
  notes,
  restate,
  code,
  simulate,
  sheet,
  random,
};
