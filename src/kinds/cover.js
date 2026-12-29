// Insurance that pays when a number crosses a line, such as a flight delay or rainfall.
import {
  MONEY,
  DUR,
  NAME,
  NUM,
  capitalize,
  does,
  lowerYou,
  parseDollars,
  parseHundredths,
  person,
  sameName,
  sayDollars,
  sayHundredths,
  verb,
} from '../shared.js';
import { DAY, parseDuration, sayDuration, seconds } from '../units.js';
import { contract, moneyConstant, timeConstant } from './contract.js';
import { DAY_JUMP, HOUR_JUMP, accept, books, jumpBy, refuse } from './simulator.js';

const says = {
  who: {
    type: 'pay',
    re: `(${NAME}) covers? (${NAME}) for (${MONEY})`,
    read: ([, insurer, covered, amount]) => ({
      insurer: person(insurer),
      covered: person(covered),
      amount: parseDollars(amount),
    }),
  },
  premium: {
    type: 'refund',
    re: `(${NAME}) pays? (${MONEY}) for it`,
    read: ([, buyer, premium]) => ({ buyer: person(buyer), premium: parseDollars(premium) }),
    ask: deal => [
      'What does the cover cost?',
      [`${does(deal.covered, 'pay')} $25 for it`, `${does(deal.covered, 'pay')} $100 for it`],
    ],
  },
  test: {
    re: `Pay out if (the [A-Za-z0-9 ]{2,40}?) is (above|below) ${NUM} ([a-z]+(?: [a-z]+){0,2})`,
    read: ([, thing, op, limit, unit]) => ({ thing, op, limit: parseHundredths(limit), unit }),
    ask: () => [
      'What has to happen for it to pay?',
      ['Pay out if the flight delay is above 120 minutes', 'Pay out if the rain is below 10 millimeters'],
    ],
  },
  end: {
    type: 'time',
    re: `Cover ends after (${DUR})`,
    read: ([, lasts]) => ({ lasts: parseDuration(lasts) }),
    ask: () => ['When does the cover end?', ['Cover ends after 7 days', 'Cover ends after 90 days']],
  },
};

const check = ({ insurer, covered, buyer, lasts }) =>
  [
    sameName(insurer, covered) && 'Nobody can insure themselves here.',
    !sameName(buyer, covered) &&
      `${capitalize(covered)} ${covered === 'You' ? 'are' : 'is'} covered, so ${lowerYou(covered)} ${verb(covered, 'pay')} for it.`,
    seconds(lasts) < 1 && 'The cover has to last some time.',
  ].filter(Boolean);

const restate = ({ insurer, covered, amount, premium, thing, op, limit, unit, lasts }) =>
  `${does(insurer, 'cover')} ${lowerYou(covered)} for ${sayDollars(amount)}. ${does(covered, 'pay')} ${sayDollars(premium)} for it. Pay out if ${thing} is ${op} ${sayHundredths(limit)} ${unit}. Cover ends after ${sayDuration(lasts)}.`;

const code = (deal, header) =>
  contract('Cover', {
    ...header,
    uses: ['usd', 'owed', 'report'],
    constants: [
      moneyConstant('AMOUNT', deal.amount),
      moneyConstant('PREMIUM', deal.premium),
      ['LIMIT', deal.limit, `${deal.thing}: ${sayHundredths(deal.limit)} ${deal.unit}, in hundredths`, 'int256'],
      timeConstant('LASTS', deal.lasts),
    ],
    people: [
      ['insurer', deal.insurer],
      ['covered', deal.covered],
    ],
    state: `
    bool public funded;
    uint256 public startedAt;
    bool public settled;
    int256 public latest; // the last number Chainlink reported, in hundredths
`,
    body: `
    // The insurer puts in the whole payout first, so the money is there before anyone buys.
    function fund() external {
        require(msg.sender == insurer, "only the insurer");
        require(!funded, "already funded");
        funded = true;
        _take(AMOUNT);
    }

    // Paying the premium starts the cover.
    function buy() external {
        require(msg.sender == covered, "only the person covered");
        require(funded && !settled, "not on offer");
        require(startedAt == 0, "already started");
        startedAt = block.timestamp;
        owed[insurer] += PREMIUM;
        _take(PREMIUM);
    }

    // Chainlink reports the number. If it crosses the limit, the claim is paid. Nobody has to file one.
    function onReport(bytes calldata metadata, bytes calldata report) external {
        _fromChainlink(metadata);
        (, int256 value) = abi.decode(report, (uint256, int256));
        require(startedAt != 0, "not started");
        require(!settled, "already settled");
        require(block.timestamp < startedAt + LASTS, "cover has ended");
        latest = value;
        if (value ${deal.op === 'above' ? '>' : '<'} LIMIT) {
            settled = true;
            owed[covered] += AMOUNT;
        }
    }

    // If nothing happened, the insurer gets the payout money back.
    function finish() external {
        require(msg.sender == insurer, "only the insurer");
        require(funded && !settled, "nothing left");
        require(startedAt == 0 || block.timestamp >= startedAt + LASTS, "still covered");
        settled = true;
        owed[insurer] += AMOUNT;
    }
`,
  });

function simulate(deal) {
  const { insurer, covered, unit } = deal;
  const amount = BigInt(deal.amount);
  const premium = BigInt(deal.premium);
  const limit = Number(deal.limit);
  const isAbove = deal.op === 'above';
  const sayNumber = value => `${sayHundredths(value)} ${unit}`;

  const sim = books([insurer, covered]);
  const { S: state, functions } = sim;
  Object.assign(state, { funded: false, startedAt: null, settled: false, latest: 0, paid: false });
  const endsAt = () => state.startedAt + seconds(deal.lasts);
  const crosses = value => (isAbove ? value > limit : value < limit);

  functions.fund = who => {
    if (who !== insurer) return refuse('only the insurer');
    if (state.funded) return refuse('already funded');
    state.funded = true;
    sim.take(who, amount);
    return accept(`${capitalize(who)} put in ${sayDollars(amount)}.`);
  };
  functions.buy = who => {
    if (who !== covered) return refuse('only the person covered');
    if (!state.funded || state.settled) return refuse('not on offer');
    if (state.startedAt !== null) return refuse('already started');
    state.startedAt = state.now;
    sim.take(who, premium);
    sim.owe(insurer, premium);
    return accept(`${capitalize(who)} paid ${sayDollars(premium)}. The cover has started.`);
  };
  functions.onReport = (who, _what, value) => {
    if (who !== 'Chainlink') return refuse('only Chainlink');
    if (state.startedAt === null) return refuse('not started');
    if (state.settled) return refuse('already settled');
    if (state.now >= endsAt()) return refuse('cover has ended');
    state.latest = value;
    const pays = crosses(value);
    if (pays) {
      state.settled = true;
      state.paid = true;
      sim.owe(covered, amount);
    }
    const line = `${deal.op} ${sayHundredths(limit)}`;
    const result = pays
      ? `That’s ${line}, so ${sayDollars(amount)} is ready for ${lowerYou(covered)}.`
      : `That isn’t ${line}, so nothing is paid.`;
    return accept(`Chainlink reported ${sayNumber(value)}. ${result}`, {
      branches: { [`value ${isAbove ? '>' : '<'} LIMIT`]: pays },
    });
  };
  functions.finish = who => {
    if (who !== insurer) return refuse('only the insurer');
    if (!state.funded || state.settled) return refuse('nothing left');
    if (state.startedAt !== null && state.now < endsAt()) return refuse('still covered');
    state.settled = true;
    sim.owe(who, amount);
    return accept(`Nothing happened, so ${sayDollars(amount)} goes back to ${lowerYou(who)}.`);
  };

  sim.moves = () => [
    { who: insurer, label: `Put in ${sayDollars(amount)}`, fn: 'fund' },
    { who: covered, label: `Buy the cover for ${sayDollars(premium)}`, fn: 'buy' },
    sim.withdrawMove(covered),
    { who: insurer, label: 'Take the payout money back', fn: 'finish' },
    sim.withdrawMove(insurer),
    {
      who: 'A stranger',
      label: 'Fake a Chainlink report',
      fn: 'onReport',
      args: [0, isAbove ? limit + 100 : limit - 100],
    },
  ];

  // One number well past the limit, one well short of it, and the limit itself. A lying node says the opposite.
  const distance = Math.max(Math.abs(limit) / 2, 200) * (isAbove ? 1 : -1);
  const past = Math.round(limit + distance);
  const short = Math.round(limit - distance);
  const thing = capitalize(deal.thing.replace(/^the /, ''));
  sim.facts = [
    { label: `${thing}: ${sayNumber(past)}`, args: [0, past], lie: short },
    { label: `${thing}: ${sayNumber(short)}`, args: [0, short], lie: past },
    { label: `Exactly ${sayNumber(limit)}`, args: [0, limit], lie: past },
  ];
  sim.tell = ([, value]) => sayNumber(value);

  sim.views = () => [
    ['funded', [], state.funded],
    ['settled', [], state.settled],
    ['latest', [], BigInt(state.latest)],
  ];
  const status = () => {
    if (state.settled) return state.paid ? 'Paid out.' : 'Over. Nothing happened.';
    if (state.startedAt !== null)
      return state.now < endsAt() ? `Covered until day ${Math.ceil(endsAt() / DAY)}` : 'The cover has ended.';
    return state.funded ? 'Waiting for the premium.' : 'Waiting for the insurer’s money.';
  };
  sim.lines = () => [status()];
  sim.flow = [
    ['Payout goes in', sayDollars(amount), 'fund'],
    ['Premium starts it', sayDollars(premium), 'buy'],
    ['Chainlink reports', deal.thing, 'onReport'],
    [
      `${capitalize(deal.op)} ${sayNumber(limit)}?`,
      'the contract compares',
      result => result.branches && Object.values(result.branches)[0] && 'onReport',
    ],
    [`${does(covered, 'get')} paid`, 'no claim form', 'withdraw'],
  ];
  sim.side = [['The cover ends', `${lowerYou(insurer)} ${verb(insurer, 'take')} the money back`, 'finish']];
  sim.jumps = [HOUR_JUMP, DAY_JUMP, jumpBy(deal.lasts)];
  return sim;
}

function sheet({ insurer, covered, thing, op, unit, lasts, ...deal }) {
  const amount = sayDollars(deal.amount);
  const premium = sayDollars(deal.premium);
  const limit = sayHundredths(deal.limit);
  return {
    title: 'Cover that pays by itself',
    parties: [
      [insurer, 'Pays if it happens'],
      [covered, 'Is covered'],
      ['Chainlink', 'Reports the number'],
    ],
    terms: [
      ['Payout', 'Sum insured', amount],
      ['Cost', 'Premium', premium],
      [
        'What sets it off',
        'Parametric trigger',
        `${capitalize(thing)} ${op} ${limit} ${unit}. Exactly ${limit} doesn’t count`,
      ],
      ['How long', 'Policy period', `${sayDuration(lasts)} after the premium is paid`],
    ],
    keep: [
      [`${does(insurer, 'put')} in ${amount}`, 'The payout is locked up before anyone buys.', 'fund'],
      [`${does(covered, 'pay')} the ${premium}`, 'The cover starts.', 'buy'],
      [
        `Chainlink reports a number ${op} ${limit}`,
        `The full ${amount} is ready for ${lowerYou(covered)}. No claim form.`,
        'onReport',
      ],
      ['Money is ready', 'Each person takes their own out.', 'withdraw'],
    ],
    breaks: [
      [
        'The cover ends and nothing happened',
        `${does(insurer, 'take')} the payout back and ${verb(insurer, 'keep')} the premium.`,
        'finish',
      ],
      [
        `${capitalize(covered)} never ${verb(covered, 'buy')} it`,
        `${capitalize(insurer)} can take the money back at any time.`,
        'finish',
      ],
      ['No report arrives in time', 'Nothing is paid, even if it really happened.', 'onReport'],
    ],
    trust: [
      'Chainlink, for getting the facts right. If the source it reads is wrong, the contract acts on it anyway.',
      'The number itself. It pays on the number, not on what anyone actually lost.',
    ],
  };
}

const random = dice => ({
  insurer: 'Zed',
  covered: dice.pick(['Ana', 'You']),
  amount: dice.cash(),
  premium: dice.cash(),
  thing: dice.pick(['the flight delay', 'the wind in Miami', 'the rain']),
  op: dice.pick(['above', 'below']),
  limit: String(dice.int(0, 30000)),
  unit: dice.pick(['minutes', 'millimeters', 'miles per hour']),
  lasts: dice.days(20),
});

export const cover = { id: 'cover', oracle: 'facts', says, check, restate, code, simulate, sheet, random };
