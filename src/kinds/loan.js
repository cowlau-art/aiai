// Dollars lent against ETH. The lender can step in if the loan is late or the ETH falls too far.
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
import { DAY, parseDuration, sayDuration, seconds } from '../units.js';
import { contract, moneyConstant, timeConstant } from './contract.js';
import { DAY_JUMP, HOUR_JUMP, accept, books, dollarsFor, etherFor, jumpBy, refuse, smaller } from './simulator.js';

const percentOf = (amount, percent) => (BigInt(amount) * percent) / 100n;

const says = {
  who: {
    type: 'pay',
    re: `(${NAME}) borrows? (${MONEY}) from (${NAME}) and leaves? (${MONEY})`,
    read: ([, borrower, amount, lender, deposit]) => ({
      borrower: person(borrower),
      amount: parseDollars(amount),
      lender: person(lender),
      deposit: parseEther(deposit),
    }),
  },
  back: {
    type: 'refund',
    re: `(${NAME}) pays? back (${MONEY}) within (${DUR})`,
    read: ([, payer, owes, within]) => ({
      payer: person(payer),
      owes: parseDollars(owes),
      within: parseDuration(within),
    }),
    ask: ({ borrower, amount }) => [
      'How much has to be paid back, and by when?',
      [
        `${does(borrower, 'pay')} back ${sayDollars(percentOf(amount, 105n))} within 30 days`,
        `${does(borrower, 'pay')} back ${sayDollars(percentOf(amount, 110n))} within 90 days`,
      ],
    ],
  },
  low: {
    type: 'cancel',
    re: `(${NAME}) can take the ETH if it(?:’s| is) worth less than (${MONEY})`,
    read: ([, taker, floor]) => ({ taker: person(taker), floor: parseDollars(floor) }),
    ask: ({ lender, owes, amount }) => [
      'If ETH falls, when can the lender step in?',
      [`${capitalize(lender)} can take the ETH if it’s worth less than ${sayDollars(percentOf(owes || amount, 120n))}`],
    ],
  },
};

const check = ({ borrower, lender, payer, taker, amount, owes, floor, within }) =>
  [
    sameName(borrower, lender) && 'The borrower and the lender are the same.',
    !sameName(payer, borrower) && 'The borrower has to be the one who pays back.',
    !sameName(taker, lender) && 'Only the lender can take the ETH.',
    BigInt(owes) < BigInt(amount) && 'The amount paid back can’t be less than the loan.',
    seconds(within) < 1 && 'The loan has to last some time.',
    BigInt(floor) < BigInt(owes) &&
      `The lender should be able to step in while the ETH still covers the debt, so that number has to be at least ${sayDollars(owes)}.`,
  ].filter(Boolean);

const notes = () => [
  'The lender only gets what’s owed, at Chainlink’s price. Anything left over goes back to the borrower.',
];

const restate = ({ borrower, lender, amount, deposit, owes, within, floor }) =>
  `${does(borrower, 'borrow')} ${sayDollars(amount)} from ${lowerYou(lender)} and ${verb(borrower, 'leave')} ${sayEther(deposit)}. ${does(borrower, 'pay')} back ${sayDollars(owes)} within ${sayDuration(within)}. ${capitalize(lender)} can take the ETH if it’s worth less than ${sayDollars(floor)}.`;

const code = (deal, header) =>
  contract('Loan', {
    ...header,
    uses: ['usd', 'price', 'owed', 'owedEth'],
    constants: [
      moneyConstant('AMOUNT', deal.amount),
      moneyConstant('OWES', deal.owes),
      ['DEPOSIT', deal.deposit, sayEther(deal.deposit)],
      moneyConstant('FLOOR', deal.floor),
      timeConstant('WITHIN', deal.within),
    ],
    people: [
      ['borrower', deal.borrower],
      ['lender', deal.lender],
    ],
    state: `
    bool public deposited;
    uint256 public lentAt;
    bool public closed;
`,
    body: `
    function deposit() external payable {
        require(msg.sender == borrower, "only the borrower");
        require(!deposited, "already funded");
        require(msg.value == DEPOSIT, "wrong amount");
        deposited = true;
    }

    function lend() external {
        require(msg.sender == lender, "only the lender");
        require(deposited && !closed, "no deposit yet");
        require(lentAt == 0, "already lent");
        lentAt = block.timestamp;
        owed[borrower] += AMOUNT;
        _take(AMOUNT);
    }

    // The borrower can change their mind until the money arrives.
    function cancel() external {
        require(msg.sender == borrower, "only the borrower");
        require(deposited && !closed && lentAt == 0, "nothing to cancel");
        closed = true;
        owedEth[borrower] += DEPOSIT;
    }

    // Paying back works even when it's late, as long as the lender hasn't stepped in.
    function repay() external {
        require(msg.sender == borrower, "only the borrower");
        require(lentAt != 0, "not lent yet");
        require(!closed, "loan is over");
        closed = true;
        owed[lender] += OWES;
        owedEth[borrower] += DEPOSIT;
        _take(OWES);
    }

    // The lender steps in when the loan is late or the ETH is worth too little.
    function takeDeposit() external {
        require(msg.sender == lender, "only the lender");
        require(lentAt != 0, "not lent yet");
        require(!closed, "loan is over");
        uint256 price = _price();
        bool late = block.timestamp >= lentAt + WITHIN;
        require(late || (DEPOSIT * price) / 1e20 < FLOOR, "the loan is healthy");
        uint256 needed = (OWES * 1e20) / price; // dollars have 6 decimals, the price 8 and ETH 18
        uint256 taken = needed < DEPOSIT ? needed : DEPOSIT;
        closed = true;
        owedEth[lender] += taken;
        owedEth[borrower] += DEPOSIT - taken;
    }
`,
  });

function simulate({ borrower, lender, within, ...deal }) {
  const amount = BigInt(deal.amount);
  const owes = BigInt(deal.owes);
  const deposit = BigInt(deal.deposit);
  const floor = BigInt(deal.floor);
  const sim = books([borrower, lender]);
  const { S: state, functions } = sim;
  Object.assign(state, { deposited: false, lentAt: null, closed: false, outcome: '' });
  const dueDate = () => state.lentAt + seconds(within);
  const worth = () => dollarsFor(deposit, state.price);

  functions.deposit = (who, value) => {
    if (who !== borrower) return refuse('only the borrower');
    if (state.deposited) return refuse('already funded');
    if (value !== deposit) return refuse('wrong amount');
    state.deposited = true;
    sim.takeEth(who, deposit);
    return accept(`${capitalize(who)} locked up ${sayEther(deposit)}.`);
  };
  functions.lend = who => {
    if (who !== lender) return refuse('only the lender');
    if (!state.deposited || state.closed) return refuse('no deposit yet');
    if (state.lentAt !== null) return refuse('already lent');
    state.lentAt = state.now;
    sim.take(who, amount);
    sim.owe(borrower, amount);
    return accept(`${capitalize(who)} lent ${sayDollars(amount)}. It’s ready for ${lowerYou(borrower)}.`);
  };
  functions.cancel = who => {
    if (who !== borrower) return refuse('only the borrower');
    if (!state.deposited || state.closed || state.lentAt !== null) return refuse('nothing to cancel');
    state.closed = true;
    state.outcome = 'Cancelled.';
    sim.oweEth(who, deposit);
    return accept(`${capitalize(who)} called it off.`);
  };
  functions.repay = who => {
    if (who !== borrower) return refuse('only the borrower');
    if (state.lentAt === null) return refuse('not lent yet');
    if (state.closed) return refuse('loan is over');
    state.closed = true;
    state.outcome = 'Paid back.';
    sim.take(who, owes);
    sim.owe(lender, owes);
    sim.oweEth(who, deposit);
    const whose = who === 'You' ? 'yours' : 'theirs';
    return accept(`${capitalize(who)} paid back ${sayDollars(owes)}, so the ETH is ${whose} again.`);
  };
  functions.takeDeposit = who => {
    if (who !== lender) return refuse('only the lender');
    if (state.lentAt === null) return refuse('not lent yet');
    if (state.closed) return refuse('loan is over');
    const problem = sim.priceProblem();
    if (problem) return refuse(problem);
    if (state.now < dueDate() && worth() >= floor) return refuse('the loan is healthy');
    const needed = etherFor(owes, state.price);
    const taken = smaller(needed, deposit);
    const rest = deposit - taken;
    state.closed = true;
    sim.oweEth(who, taken);
    sim.oweEth(borrower, rest);
    state.outcome = `${capitalize(who)} took ${about(taken)}.`;
    if (rest) state.outcome += ` ${about(rest)} went back to ${lowerYou(borrower)}.`;
    else if (needed > deposit) state.outcome += ' It wasn’t enough to cover the debt.';
    return accept(state.outcome);
  };

  sim.moves = () => [
    { who: borrower, label: `Lock up ${sayEther(deposit)}`, fn: 'deposit', value: deposit },
    { who: lender, label: `Lend ${sayDollars(amount)}`, fn: 'lend' },
    { who: borrower, label: `Pay back ${sayDollars(owes)}`, fn: 'repay' },
    { who: borrower, label: 'Call it off', fn: 'cancel' },
    { who: lender, label: 'Take the ETH', fn: 'takeDeposit' },
    sim.withdrawMove(borrower),
    sim.withdrawMove(lender),
    { who: 'A stranger', label: 'Try to take the ETH', fn: 'takeDeposit' },
  ];
  sim.views = () => [
    ['deposited', [], state.deposited],
    ['closed', [], state.closed],
  ];
  const status = () => {
    if (state.outcome) return state.outcome;
    if (!state.deposited) return 'Waiting for the ETH.';
    if (state.lentAt === null) return 'Waiting for the loan.';
    return `Due on day ${Math.ceil(dueDate() / DAY)}`;
  };
  sim.lines = () => {
    const lines = [status()];
    if (state.deposited && !state.closed && state.price)
      lines.push(`The ETH is worth ${cents2(worth())}. The lender can step in below ${sayDollars(floor)}.`);
    return lines;
  };
  sim.flow = [
    ['ETH goes in', sayEther(deposit), 'deposit'],
    [does(lender, 'lend'), sayDollars(amount), 'lend'],
    ['Chainlink watches the price', `it has to stay above ${sayDollars(floor)}`, 'takeDeposit'],
    ['Paid back', `${sayDollars(owes)}, and the ETH comes back`, 'repay'],
  ];
  sim.side = [
    ['Late, or ETH falls', `${lowerYou(lender)} ${verb(lender, 'take')} what’s owed`, 'takeDeposit'],
    ['No loan arrives', `${lowerYou(borrower)} ${verb(borrower, 'cancel')}`, 'cancel'],
  ];
  sim.jumps = [HOUR_JUMP, DAY_JUMP, jumpBy(within)];
  return sim;
}

function sheet({ borrower, lender, within, ...deal }) {
  const amount = sayDollars(deal.amount);
  const owes = sayDollars(deal.owes);
  const deposit = sayEther(deal.deposit);
  const floor = sayDollars(deal.floor);
  const interest = BigInt(deal.owes) - BigInt(deal.amount);
  return {
    title: 'A loan against ETH',
    parties: [
      [borrower, 'Borrows'],
      [lender, 'Lends'],
      ['Chainlink', 'Gives the price of ETH'],
    ],
    terms: [
      ['Loan', 'Principal', amount],
      [
        'Paid back',
        'Repayment amount',
        `${owes}, so ${interest ? `${sayDollars(interest)} in interest` : 'no interest'}`,
      ],
      ['Due', 'Maturity', `${sayDuration(within)} after the loan is made`],
      ['Locked up', 'Collateral', deposit],
      ['Danger line', 'Liquidation threshold', `The ETH is worth less than ${floor}`],
    ],
    keep: [
      [`${does(borrower, 'lock')} up ${deposit}`, 'The contract holds it.', 'deposit'],
      [`${does(lender, 'lend')} ${amount}`, `It’s ready for ${lowerYou(borrower)}, and the clock starts.`, 'lend'],
      [
        `${does(borrower, 'pay')} back ${owes}`,
        'All the ETH comes back. Late still works, if the lender hasn’t stepped in.',
        'repay',
      ],
      ['Money is ready', 'Each person takes their own out.', 'withdraw'],
    ],
    breaks: [
      [
        'It’s late',
        `${capitalize(lender)} can take ${owes} worth of the ETH. Anything left goes back to ${lowerYou(borrower)}.`,
        'takeDeposit',
      ],
      [
        `The ETH falls below ${floor}`,
        `${capitalize(lender)} can do the same, even before it’s due. There’s no warning.`,
        'takeDeposit',
      ],
      [
        `The ETH falls below ${owes}`,
        `${does(lender, 'get')} all of it and still ${verb(lender, 'lose')} money.`,
        'takeDeposit',
      ],
      ['The lender never pays', `${capitalize(borrower)} can call it off and take the ETH back.`, 'cancel'],
    ],
    trust: ['Chainlink, for the price. If it goes quiet, the lender has to wait, and the borrower can still pay back.'],
  };
}

function random(dice) {
  const borrower = dice.pick(['Ben', 'You']);
  const amount = dice.cash();
  const owes = String(percentOf(amount, BigInt(dice.int(100, 130))));
  return {
    borrower,
    amount,
    lender: 'Ana',
    deposit: dice.coins(),
    payer: borrower,
    owes,
    within: dice.days(20),
    taker: 'Ana',
    floor: String(percentOf(owes, BigInt(dice.int(100, 180)))),
  };
}

export const loan = { id: 'loan', oracle: 'price', says, check, notes, restate, code, simulate, sheet, random };
