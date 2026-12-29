// Payment on delivery, minus a cut for every hour a sensor counted outside a temperature limit.
import {
  DUR,
  MONEY,
  NAME,
  PCT,
  capitalize,
  cents2,
  does,
  lowerYou,
  parseDollars,
  parsePercent,
  person,
  sameName,
  sayDollars,
  sayPercent,
  verb,
} from '../shared.js';
import { parseDuration, sayDuration, seconds } from '../units.js';
import { contract, moneyConstant, timeConstant } from './contract.js';
import { DAY_JUMP, HOUR_JUMP, accept, books, jumpBy, refuse } from './simulator.js';

// What Chainlink's reports are about.
const DELIVERED = 1;
const BAD_HOURS = 2;

const says = {
  who: {
    type: 'pay',
    re: `(${NAME}) pays? (${NAME}) (${MONEY}) when Chainlink reports the delivery`,
    read: ([, buyer, seller, amount]) => ({
      buyer: person(buyer),
      seller: person(seller),
      amount: parseDollars(amount),
    }),
  },
  heat: {
    type: 'cancel',
    re: `Each hour (above|below) (-?\\d{1,3}) degrees takes off ${PCT},? up to ${PCT}`,
    read: ([, op, at, rate, max]) => ({
      heat: { op, at: Number(at), rate: parsePercent(rate), max: parsePercent(max) },
    }),
  },
  back: {
    type: 'refund',
    re: `Refund (${NAME}) after (${DUR})`,
    read: ([, refundTo, after]) => ({ refundTo: person(refundTo), refundAfter: parseDuration(after) }),
    ask: ({ buyer }) => [
      'What if it never arrives?',
      [`Refund ${lowerYou(buyer)} after 30 days`, `Refund ${lowerYou(buyer)} after 60 days`],
    ],
  },
};

const check = ({ buyer, seller, refundTo, refundAfter, heat }) =>
  [
    sameName(buyer, seller) && 'The buyer and the seller are the same.',
    !sameName(refundTo, buyer) && `A refund goes back to whoever paid, which is ${lowerYou(buyer)}.`,
    seconds(refundAfter) < 1 && 'The refund date has to be later.',
    heat &&
      (heat.rate < 1 || heat.rate > heat.max || heat.max > 10000) &&
      'The temperature penalty has to be above 0%, and its limit can’t be smaller than that or over 100%.',
  ].filter(Boolean);

function restate({ buyer, seller, amount, heat, refundAfter }) {
  const spoilage = heat
    ? ` Each hour ${heat.op} ${heat.at} degrees takes off ${sayPercent(heat.rate)}, up to ${sayPercent(heat.max)}.`
    : '';
  return `${does(buyer, 'pay')} ${lowerYou(seller)} ${sayDollars(amount)} when Chainlink reports the delivery.${spoilage} Refund ${lowerYou(buyer)} after ${sayDuration(refundAfter)}.`;
}

const code = ({ amount, buyer, seller, heat, refundAfter }, header) =>
  contract('Delivery', {
    ...header,
    uses: ['usd', 'owed', 'report'],
    constants: [
      moneyConstant('AMOUNT', amount),
      timeConstant('REFUND_AFTER', refundAfter),
      ...(heat
        ? [
            [
              'HOUR_COSTS',
              heat.rate,
              `${sayPercent(heat.rate)} for each hour ${heat.op} ${heat.at} degrees, in hundredths of a percent`,
            ],
            ['MOST', heat.max, sayPercent(heat.max)],
          ]
        : []),
    ],
    people: [
      ['buyer', buyer],
      ['seller', seller],
    ],
    state: `
    uint256 public fundedAt;
    bool public settled;
${heat ? '    uint256 public badHours; // hours outside the temperature limit, counted by the sensor\n' : ''}`,
    body: `
    function fund() external {
        require(msg.sender == buyer, "only the buyer");
        require(fundedAt == 0, "already funded");
        fundedAt = block.timestamp;
        _take(AMOUNT);
    }

    // Report 1 is the delivery.${heat ? ' Report 2 is the number of bad hours the sensor has counted so far.' : ''}
    function onReport(bytes calldata metadata, bytes calldata report) external {
        _fromChainlink(metadata);
        (uint256 what, ${heat ? 'int256 value' : ''}) = abi.decode(report, (uint256, int256));
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp < fundedAt + REFUND_AFTER, "too late");
${
  heat
    ? `        if (what == 2) {
            require(value >= 0 && uint256(value) >= badHours, "the count can't go down");
            badHours = uint256(value);
            return;
        }
`
    : ''
}        require(what == 1, "unknown report");
        settled = true;
${
  heat
    ? `        uint256 loss = badHours < MOST / HOUR_COSTS + 1 ? badHours * HOUR_COSTS : MOST;
        uint256 cut = (AMOUNT * loss) / 10000;
        owed[buyer] += cut;
        owed[seller] += AMOUNT - cut;
`
    : '        owed[seller] += AMOUNT;\n'
}    }

    function refund() external {
        require(msg.sender == buyer, "only the buyer");
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp >= fundedAt + REFUND_AFTER, "too early");
        settled = true;
        owed[buyer] += AMOUNT;
    }
`,
  });

const sayBadHours = count => `${count} bad hour${count === 1 ? '' : 's'}`;

function simulate({ buyer, seller, heat, refundAfter, ...deal }) {
  const amount = BigInt(deal.amount);
  const sim = books([buyer, seller]);
  const { S: state, functions } = sim;
  Object.assign(state, { fundedAt: null, settled: false, badHours: 0, outcome: '' });
  const refundDate = () => state.fundedAt + seconds(refundAfter);
  const loss = () => (heat ? Math.min(state.badHours * heat.rate, heat.max) : 0);

  functions.fund = who => {
    if (who !== buyer) return refuse('only the buyer');
    if (state.fundedAt !== null) return refuse('already funded');
    state.fundedAt = state.now;
    sim.take(who, amount);
    return accept(`${capitalize(who)} put in ${sayDollars(amount)}.`);
  };
  functions.onReport = (who, what, value) => {
    if (who !== 'Chainlink') return refuse('only Chainlink');
    if (state.fundedAt === null) return refuse('not funded');
    if (state.settled) return refuse('already settled');
    if (state.now >= refundDate()) return refuse('too late');
    if (heat && what === BAD_HOURS) {
      // The sensor sends its total so far, so a smaller number has to be wrong.
      if (value < 0 || value < state.badHours) return refuse("the count can't go down");
      state.badHours = value;
      return accept(`The sensor has counted ${sayBadHours(value)}. That takes off ${sayPercent(loss())}.`, {
        branches: { 'what == 2': true },
        onlyCounted: true,
      });
    }
    if (what !== DELIVERED) return refuse('unknown report');
    state.settled = true;
    const cut = (amount * BigInt(loss())) / 10000n;
    sim.owe(buyer, cut);
    sim.owe(seller, amount - cut);
    const returned = cut ? `, ${cents2(cut)} back to ${lowerYou(buyer)}` : '';
    state.outcome = `Delivered. ${cents2(amount - cut)} for ${lowerYou(seller)}${returned}.`;
    return accept(state.outcome, { branches: { 'what == 2': false } });
  };
  functions.refund = who => {
    if (who !== buyer) return refuse('only the buyer');
    if (state.fundedAt === null) return refuse('not funded');
    if (state.settled) return refuse('already settled');
    if (state.now < refundDate()) return refuse('too early');
    state.settled = true;
    state.outcome = 'It never arrived. Refunded.';
    sim.owe(who, amount);
    return accept(`It never arrived, so ${sayDollars(amount)} goes back to ${lowerYou(who)}.`);
  };

  sim.moves = () => [
    { who: buyer, label: `Put in ${sayDollars(amount)}`, fn: 'fund' },
    { who: buyer, label: 'Take the refund', fn: 'refund' },
    sim.withdrawMove(buyer),
    sim.withdrawMove(seller),
    { who: seller, label: 'Say it arrived, without Chainlink', fn: 'onReport', args: [DELIVERED, 0] },
  ];

  sim.facts = [{ label: 'It arrived', args: [DELIVERED, 0], lie: 0, quiet: true }];
  if (heat)
    for (const more of [1, 4, 24])
      sim.facts.push({
        label: `${more} more hour${more > 1 ? 's' : ''} ${heat.op} ${heat.at}°`,
        args: [BAD_HOURS, more],
        more,
        lie: 0,
      });
  // "4 more hours" depends on how many have been counted already.
  sim.refresh = () => {
    for (const fact of sim.facts) {
      if (!fact.more) continue;
      fact.args = [BAD_HOURS, state.badHours + fact.more];
      fact.lie = state.badHours;
    }
  };
  sim.tell = ([what, value]) => (what === DELIVERED ? 'arrived' : sayBadHours(value));

  sim.views = () => [['settled', [], state.settled], ...(heat ? [['badHours', [], BigInt(state.badHours)]] : [])];
  sim.lines = () => [
    state.outcome || (state.fundedAt === null ? 'Waiting for the money.' : 'Waiting for the delivery.'),
    ...(heat ? [`Bad hours so far: ${state.badHours}, minus ${sayPercent(loss())}`] : []),
  ];
  const ifDelivered = result => !result.onlyCounted && 'onReport';
  sim.flow = [
    ['Money goes in', sayDollars(amount), 'fund'],
    ...(heat
      ? [['The sensor counts', `hours ${heat.op} ${heat.at}°`, result => result.onlyCounted && 'onReport']]
      : []),
    ['Chainlink reports', 'it arrived', ifDelivered],
    [`${does(seller, 'get')} paid`, heat ? 'minus any spoilage' : 'in full', ifDelivered],
  ];
  sim.side = [['It never comes', `${lowerYou(buyer)} ${verb(buyer, 'get')} a refund`, 'refund']];
  sim.jumps = [HOUR_JUMP, DAY_JUMP, jumpBy(refundAfter)];
  return sim;
}

function sheet({ buyer, seller, heat, refundAfter, ...deal }) {
  const amount = sayDollars(deal.amount);
  const spoilage = () => {
    const least =
      heat.max < 10000
        ? `${capitalize(seller)} still ${verb(seller, 'get')} at least ${sayPercent(10000 - heat.max)}, even if it’s all ruined.`
        : 'It can go all the way to zero.';
    return [
      'The sensor counts bad hours',
      `Each one takes ${sayPercent(heat.rate)} off, and that part goes back to ${lowerYou(buyer)}. ${least}`,
      'onReport',
    ];
  };
  return {
    title: 'Payment on delivery',
    parties: [
      [buyer, 'Pays'],
      [seller, 'Ships it and gets paid'],
      ['Chainlink', heat ? 'Reports the delivery and the sensor' : 'Reports the delivery'],
    ],
    terms: [
      ['Price', 'Consideration', amount],
      ...(heat
        ? [
            [
              'Temperature',
              'Quality adjustment',
              `${sayPercent(heat.rate)} off for each hour ${heat.op} ${heat.at}°, up to ${sayPercent(heat.max)}`,
            ],
          ]
        : []),
      ['Refund date', 'Long-stop date', `${sayDuration(refundAfter)} after the money goes in`],
    ],
    keep: [
      [`${does(buyer, 'put')} in ${amount}`, 'The contract holds it.', 'fund'],
      [
        'Chainlink reports the delivery',
        `The money is ready for ${lowerYou(seller)}${heat ? ', minus any temperature cut' : ''}.`,
        'onReport',
      ],
      ['Money is ready', 'Each person takes their own out.', 'withdraw'],
    ],
    breaks: [
      ...(heat ? [spoilage()] : []),
      [
        'No delivery is reported by the refund date',
        `${capitalize(buyer)} can take the full ${amount} back.`,
        'refund',
      ],
    ],
    trust: [
      'Chainlink, for getting the facts right. If the source it reads is wrong, the contract acts on it anyway.',
      ...(heat ? ['The sensor. Someone could keep it cooler than the goods.'] : []),
    ],
  };
}

function random(dice) {
  const buyer = dice.pick(['the shop', 'You']);
  const rate = dice.int(1, 4000);
  return {
    buyer,
    seller: 'Ana',
    amount: dice.cash(),
    ...(dice.chance(0.7)
      ? { heat: { op: dice.pick(['above', 'below']), at: dice.int(-30, 40), rate, max: dice.int(rate, 10000) } }
      : {}),
    refundTo: buyer,
    refundAfter: dice.days(20),
  };
}

export const delivery = { id: 'delivery', oracle: 'facts', says, check, restate, code, simulate, sheet, random };
