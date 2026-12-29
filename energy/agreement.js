// A power agreement with up to ten clauses. Exact sentences in, then a contract holding only the clauses that were asked for.
// parse() reads the sentences, restate() writes them back, solidity() writes the contract, and agreement() plays the same
// rules in JavaScript. test/agreement.test.js runs random deals through the contract and the model and compares every step.
import { INT, parseInteger, sayWhole } from '../src/shared.js';
import { DAY, HOUR } from './model.js';

const MONEY = '\\$(\\d[\\d,]*(?:\\.\\d{1,2})?(?: ?(?:k|million))?)';
const MAX_PRICE = 1e6; // $10,000 a MWh
const MAX_AMOUNT = 1e12; // $10 billion

function parseCents(text) {
  const [, number, scale] = /^([\d,]+(?:\.\d+)?) ?(k|million)?$/i.exec(text);
  const times = !scale ? 1 : scale.toLowerCase() === 'k' ? 1e3 : 1e6;
  return Math.round(Number(number.replace(/,/g, '')) * times * 100);
}
export function usd(cents) {
  const digits = cents % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {};
  return (cents < 0 ? '−$' : '$') + (Math.abs(cents) / 100).toLocaleString('en-US', digits);
}
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

// Each clause: what a lawyer would call it, how it's written, what it becomes, how it's said back, and what's wrong with
// it if the numbers don't work. Money is in cents.
export const CLAUSES = [
  {
    id: 'size',
    name: 'What you’re buying',
    law: 'Contract quantity and term',
    re: `(?:I |We )?buy ${INT} MW of (wind|solar) for ${INT} months?`,
    read: ([, mw, fuel, months]) => ({
      mw: parseInteger(mw),
      fuel: fuel.toLowerCase(),
      months: parseInteger(months),
    }),
    say: ({ mw, fuel, months }) => `Buy ${sayWhole(mw)} MW of ${fuel} for ${plural(months, 'month')}.`,
    problem({ mw, months }) {
      if (mw < 1 || mw > 1000) return 'The size has to be between 1 and 1,000 MW.';
      if (months < 1 || months > 12) return 'This runs on one year of prices, so pick 1 to 12 months.';
    },
  },
  {
    id: 'price',
    name: 'The price',
    law: 'Fixed price or collar',
    re: `the price (?:is fixed at ${MONEY}|stays between ${MONEY} and ${MONEY})`,
    read: ([, fixed, low, high]) => ({ low: parseCents(fixed || low), high: parseCents(fixed || high) }),
    say: ({ low, high }) =>
      low === high ? `The price is fixed at ${usd(low)}.` : `The price stays between ${usd(low)} and ${usd(high)}.`,
    problem({ low, high }) {
      if (low > high) return 'The low price is above the high price.';
      if (high > MAX_PRICE) return 'Keep the price under $10,000.';
    },
  },
  {
    id: 'stop',
    name: 'Negative prices',
    law: 'Negative price suspension',
    re: `nobody pays when the market price is below ${MONEY}`,
    read: ([, price]) => parseCents(price),
    say: price => `Nobody pays when the market price is below ${usd(price)}.`,
    problem: price => price > MAX_PRICE && 'Keep that price under $10,000.',
  },
  {
    id: 'cap',
    name: 'A limit on what the farm pays',
    law: 'Liability cap per MWh',
    re: `the farm never pays more than ${MONEY} per MWh`,
    read: ([, price]) => parseCents(price),
    say: price => `The farm never pays more than ${usd(price)} per MWh.`,
    problem: price => (price < 1 || price > MAX_PRICE) && 'That limit has to be between $0.01 and $10,000.',
  },
  {
    id: 'most',
    name: 'A limit on volume',
    law: 'Maximum hourly quantity',
    re: `only the first ${INT} MWh each hour count`,
    read: ([, number]) => parseInteger(number),
    say: mwh => `Only the first ${sayWhole(mwh)} MWh each hour count.`,
    problem: mwh => (mwh < 1 || mwh > 10000) && 'The hourly limit has to be between 1 and 10,000 MWh.',
  },
  {
    id: 'promise',
    name: 'Promised output',
    law: 'Output guarantee with liquidated damages',
    re: `the farm promises ${INT} MWh a month,? or pays ${MONEY} for each MWh short,? up to ${MONEY} in total`,
    read: ([, mwh, rate, cap]) => ({ mwh: parseInteger(mwh), rate: parseCents(rate), cap: parseCents(cap) }),
    say: ({ mwh, rate, cap }) =>
      `The farm promises ${sayWhole(mwh)} MWh a month, or pays ${usd(rate)} for each MWh short, up to ${usd(cap)} in total.`,
    problem({ mwh, rate, cap }) {
      const isInRange = mwh >= 1 && mwh <= 1e6 && rate >= 1 && rate <= MAX_PRICE && cap >= 1 && cap <= MAX_AMOUNT;
      if (!isInRange) return 'Those promised amounts are out of range.';
    },
  },
  {
    id: 'storm',
    name: 'Storms',
    law: 'Force majeure',
    re: `storms don[’']t count if the judge agrees`,
    read: () => true,
    say: () => 'Storms don’t count if the judge agrees.',
  },
  {
    id: 'dispute',
    name: 'Arguments',
    law: 'Dispute resolution',
    re: `either side can dispute a bill for ${INT} days?,? and the judge decides`,
    read: ([, number]) => parseInteger(number),
    say: time => `Either side can dispute a bill for ${plural(time, 'day')}, and the judge decides.`,
    problem: time => (time < 1 || time > 60) && 'The time to dispute has to be 1 to 60 days.',
  },
  {
    id: 'missing',
    name: 'Missing prices',
    law: 'Market disruption fallback',
    re: `if a price is missing for ${INT} days?,? that hour doesn[’']t count`,
    read: ([, number]) => parseInteger(number),
    say: wait => `If a price is missing for ${plural(wait, 'day')}, that hour doesn’t count.`,
    problem: wait => (wait < 1 || wait > 60) && 'The wait for a missing price has to be 1 to 60 days.',
  },
  {
    id: 'exit',
    name: 'Leaving early',
    law: 'Early termination for convenience',
    re: `either side can leave with ${INT} (?:day[’']s|days[’']) notice and a ${MONEY} fee`,
    read: ([, days, fee]) => ({ days: parseInteger(days), fee: parseCents(fee) }),
    say: ({ days, fee }) =>
      `Either side can leave with ${days === 1 ? '1 day’s' : `${days} days’`} notice and a ${usd(fee)} fee.`,
    problem(exit) {
      if (exit.days < 1 || exit.days > 180) return 'Notice has to be 1 to 180 days.';
      if (exit.fee > MAX_AMOUNT) return 'That fee is out of range.';
    },
  },
  {
    id: 'margin',
    name: 'Collateral',
    law: 'Credit support',
    re: `each side leaves ${MONEY},? and tops up within ${INT} days? if it falls below ${MONEY}`,
    read: ([, amount, days, min]) => ({
      amount: parseCents(amount),
      days: parseInteger(days),
      min: parseCents(min),
    }),
    say: ({ amount, days, min }) =>
      `Each side leaves ${usd(amount)}, and tops up within ${plural(days, 'day')} if it falls below ${usd(min)}.`,
    problem(margin) {
      if (margin.min < 1 || margin.min > margin.amount || margin.amount > MAX_AMOUNT)
        return 'The minimum has to be above zero and no more than the starting amount.';
      if (margin.days < 1 || margin.days > 60) return 'The time to top up has to be 1 to 60 days.';
    },
  },
];
const problemOnly = text => ({ deal: null, ok: false, issues: [{ level: 'error', text }] });
// What to ask for if one of the three clauses every deal needs is missing.
const QUESTIONS = {
  size: {
    text: 'How much power, and for how long?',
    fixes: [
      { label: '100 MW of wind for a year', append: ' Buy 100 MW of wind for 12 months.' },
      { label: '50 MW of solar for 6 months', append: ' Buy 50 MW of solar for 6 months.' },
    ],
  },
  price: {
    text: 'What price do you want?',
    fixes: [
      { label: 'Fixed at $35', append: ' The price is fixed at $35.' },
      { label: 'Between $25 and $50', append: ' The price stays between $25 and $50.' },
    ],
  },
  margin: {
    text: 'How much should each side leave as collateral? Without it, nothing backs the promise.',
    fixes: [
      {
        label: '$4 million each',
        append: ' Each side leaves $4,000,000, and tops up within 3 days if it falls below $2,000,000.',
      },
      {
        label: '$500,000 each',
        append: ' Each side leaves $500,000, and tops up within 3 days if it falls below $250,000.',
      },
    ],
  },
};
export const REQUIRED = Object.keys(QUESTIONS);
const SENTENCE_END = /[.!]\s+|[.!]$|;\s*/;

export function parse(input) {
  const text = String(input).normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!text) return problemOnly('Type a deal to start.');
  if (text.length > 2000) return problemOnly('Keep it under 2,000 characters.');

  const deal = {};
  const issues = [];
  const refuse = text => issues.push({ level: 'error', text });
  const sentences = text
    .split(SENTENCE_END)
    .map(sentence => sentence.trim())
    .filter(Boolean);
  for (const sentence of sentences) {
    const matchOf = clause => new RegExp(`^${clause.re}$`, 'i').exec(sentence);
    const clause = CLAUSES.find(matchOf);
    if (!clause) {
      refuse(`I don’t know what to do with “${sentence}”.`);
    } else if (clause.id in deal) {
      refuse(`The deal covers this twice: “${sentence}”.`);
    } else {
      const terms = clause.read(matchOf(clause));
      deal[clause.id] = terms;
      const problem = clause.problem?.(terms);
      if (problem) refuse(problem);
    }
  }
  for (const id of REQUIRED) if (!(id in deal)) issues.push({ level: 'question', ...QUESTIONS[id] });
  return { deal, ok: !issues.length, issues };
}

export const clausesIn = deal => CLAUSES.filter(clause => clause.id in deal);
export const restate = deal =>
  clausesIn(deal)
    .map(clause => clause.say(deal[clause.id]))
    .join(' ');
export const needsJudge = deal => !!(deal.storm || deal.dispute);

/* ---- the contract */
export const fromCents = cents => BigInt(cents) * 10000n; // money in the contract has 6 decimals

const COMMENT_WIDTH = 112;
function commentFrom(text) {
  const lines = ['//'];
  for (const word of text.replace(/’/g, "'").split(' ')) {
    if (`${lines.at(-1)} ${word}`.length > COMMENT_WIDTH) lines.push('// ' + word);
    else lines[lines.length - 1] += ' ' + word;
  }
  return lines.join('\n') + '\n';
}

// The Solidity each clause adds, by where it goes in the contract. Each piece gets the clause's own terms.
const CLAUSE_CODE = {
  size: {
    constants: ({ months }) => `    uint256 public constant MONTHS = ${months};
`,
  },
  price: {
    constants: ({ low, high }) => `    int256 public constant LOW = ${fromCents(low)};
    int256 public constant HIGH = ${fromCents(high)};
`,
    gap: () => `        int256 gap = price > HIGH ? price - HIGH : price < LOW ? price - LOW : int256(0);
`,
  },
  stop: {
    constants: price => `    int256 public constant STOP_BELOW = ${fromCents(price)};
`,
    gap: () => `        if (price < STOP_BELOW) gap = 0;
`,
  },
  cap: {
    constants: price => `    int256 public constant FARM_PAYS_AT_MOST = ${fromCents(price)};
`,
    gap: () => `        if (gap > FARM_PAYS_AT_MOST) gap = FARM_PAYS_AT_MOST;
`,
  },
  most: {
    constants: mwh => `    uint256 public constant MOST_PER_HOUR = ${mwh * 1000};
`,
    volume: () => `        if (kwh > MOST_PER_HOUR) kwh = MOST_PER_HOUR;
`,
  },
  promise: {
    constants: ({ mwh, rate, cap }) => `    uint256 public constant PROMISED = ${mwh * 1000}; // kWh a month
    uint256 public constant SHORT_RATE = ${fromCents(rate)};
    uint256 public constant SHORT_LIMIT = ${fromCents(cap)};
`,
    state: () => `    uint256 public made; // kWh this month
    uint256 public excused; // hours this month that don't count
    uint256 public shortPaid; // damages charged so far
`,
    volume: () => `        made += kwh;
`,
    skip: () => `        excused++;
`,
    bill: () => `        uint256 target = (PROMISED * (hoursInBill - excused)) / MONTH;
        if (made < target) {
            uint256 damages = ((target - made) * SHORT_RATE) / 1000;
            if (damages > SHORT_LIMIT - shortPaid) damages = SHORT_LIMIT - shortPaid;
            shortPaid += damages;
            running += int256(damages);
        }
        made = 0;
        excused = 0;
`,
  },
  storm: {
    state: () => `    uint256 public stormFrom;
    uint256 public stormTo;
    uint256 public stormClaimedAt;
    bool public stormAgreed;
`,
    hour: () => `        if (h >= stormFrom && h < stormTo) {
            // The judge gets ten days to answer the farm. No answer means the hours count.
            require(stormAgreed || block.timestamp >= stormClaimedAt + 10 days, "waiting for the judge");
            if (stormAgreed) return _skip(h);
        }
`,
    functions: () => `
    // The farm asks for up to 30 days to be excused. They have to be hours that haven't run yet.
    function claimStorm(uint256 from, uint256 to) external {
        require(msg.sender == farm, "only the farm");
        require(status == Status.Live, "not live");
        require(nextHour >= stormTo, "one storm at a time");
        require(from >= nextHour && to > from && to - from <= 720, "bad hours");
        stormFrom = from;
        stormTo = to;
        stormClaimedAt = block.timestamp;
        stormAgreed = false;
    }

    function answerStorm(bool agreed) external {
        require(msg.sender == judge, "only the judge");
        require(nextHour < stormTo && !stormAgreed, "nothing to answer");
        if (agreed) stormAgreed = true;
        else stormTo = stormFrom;
    }
`,
  },
  dispute: {
    constants: days => `    uint256 public constant DISPUTE_TIME = ${days} days;
`,
    billFields: () => `        bool disputed;
        bool ruled;
`,
    billValues: () => ', false, false',
    pay: () => `        require(!b.disputed, "in dispute");
        require(b.ruled || block.timestamp >= b.madeAt + DISPUTE_TIME, "can still be disputed");
`,
    functions: () => `
    function dispute() external {
        _side();
        require(paidBills < bills.length, "nothing to dispute");
        Bill storage b = bills[bills.length - 1];
        require(!b.disputed && !b.ruled, "already disputed");
        require(block.timestamp < b.madeAt + DISPUTE_TIME, "too late");
        b.disputed = true;
    }

    // The judge sets the final amount for a disputed bill. Code can't tell who's right, so this is a person.
    function rule(uint256 bill, int256 toBuyer) external {
        require(msg.sender == judge, "only the judge");
        require(bill < bills.length && bills[bill].disputed, "no dispute");
        require(toBuyer > -1e18 && toBuyer < 1e18, "bad amount");
        bills[bill].disputed = false;
        bills[bill].ruled = true;
        bills[bill].toBuyer = toBuyer;
    }
`,
  },
  missing: {
    constants: days => `    uint256 public constant MISSING_AFTER = ${days} days;
`,
    read: () => `        (bool here, int256 price, int256 meter) = _look(h);
        if (!here) {
            require(block.timestamp >= (h + 1) * 3600 + MISSING_AFTER, "waiting for data");
            return _skip(h);
        }
`,
    look: () => `
    function _look(uint256 h) private view returns (bool, int256, int256) {
        try feed.read(PRICE, h) returns (int256 price) {
            try feed.read(METER, h) returns (int256 meter) {
                return (true, price, meter);
            } catch {}
        } catch {}
        return (false, 0, 0);
    }
`,
  },
  exit: {
    constants: ({ days, fee }) => `    uint256 public constant NOTICE = ${days * 24}; // hours
    int256 public constant EXIT_FEE = ${fromCents(fee)};
`,
    state: () => `    uint256 public leaver; // 1 for the buyer, 2 for the farm
`,
    lastHour: () => `            if (leaver == 1) running -= EXIT_FEE;
            if (leaver == 2) running += EXIT_FEE;
`,
    functions: () => `
    function leave() external {
        uint256 me = _side();
        require(status == Status.Live, "not live");
        require(leaver == 0, "already leaving");
        uint256 end = block.timestamp / 3600 + NOTICE;
        require(end > nextHour && end < endHour, "ends sooner anyway");
        endHour = end;
        leaver = me + 1;
    }
`,
  },
  margin: {
    constants: ({ amount, days, min }) => `    uint256 public constant COLLATERAL = ${fromCents(amount)};
    uint256 public constant MINIMUM = ${fromCents(min)};
    uint256 public constant TOP_UP_TIME = ${days} days;
`,
    join: () => `    // Both sides put in their collateral before the first hour. The second one in starts the deal.
    function join() external {
        uint256 me = _side();
        require(status == Status.Waiting, "already started");
        require(held[me] == 0, "already joined");
        require(block.timestamp / 3600 < firstHour, "too late");
        held[me] = COLLATERAL;
        if (held[1 - me] > 0) status = Status.Live;
        _move(msg.sender, address(this), COLLATERAL);
    }

`,
    functions: () => `    function _check(uint256 who) private {
        if (held[who] >= MINIMUM) {
            calledAt[who] = 0;
        } else if (calledAt[who] == 0) {
            calledAt[who] = block.timestamp;
            emit TopUpNeeded(who);
        }
    }

    function topUp(uint256 amount) external {
        uint256 me = _side();
        require(status == Status.Live, "not live");
        require(amount > 0, "nothing sent");
        held[me] += amount;
        _check(me);
        _move(msg.sender, address(this), amount);
    }

    // If the other side doesn't top up in time, you can end the deal and keep up to the minimum from what it has left.
    function endForNoTopUp() external {
        uint256 them = 1 - _side();
        require(status == Status.Live, "not live");
        require(calledAt[them] != 0, "no top-up needed");
        require(block.timestamp >= calledAt[them] + TOP_UP_TIME, "too early");
        uint256 fee = held[them] < MINIMUM ? held[them] : MINIMUM;
        held[them] -= fee;
        held[1 - them] += fee;
        _over();
    }
`,
  },
};

// Lines that belong to a clause are tagged while the contract is put together, so the page can light them up as they run.
// These two characters never appear in the text: the first starts a tag and the second ends it.
const TAG_START = '\u0001';
const TAG_END = '\u0002';
const tagged = (id, code) => TAG_START + id + TAG_END + code + TAG_START + TAG_END;

// Splits tagged code into { text, clause } lines. A line belongs to the first clause that wrote something on it.
function readTags(source) {
  const lines = [];
  const open = [];
  let line = { text: '', clause: '' };
  for (const part of source.split(/(\u0001[a-z]*\u0002|\n)/)) {
    if (part === '\n') {
      lines.push(line);
      line = { text: '', clause: '' };
    } else if (part.startsWith(TAG_START)) {
      const id = part.slice(1, -1);
      if (id) open.push(id);
      else open.pop();
    } else {
      line.text += part;
      if (part.trim()) line.clause ||= open.at(-1) || '';
    }
  }
  return lines;
}

// Returns the code, and its lines with the clause each one belongs to. A month is 720 hours, except in the tests.
export function solidity(deal, { billHours = 720 } = {}) {
  const has = id => id in deal;
  const part = (id, place) => (has(id) ? tagged(id, CLAUSE_CODE[id][place](deal[id])) : '');
  const everyPart = place =>
    clausesIn(deal)
      .filter(({ id }) => CLAUSE_CODE[id][place])
      .map(({ id }) => part(id, place))
      .join('');
  const ifJudge = code => (needsJudge(deal) ? code : '');
  const terms = clausesIn(deal).map(clause => tagged(clause.id, commentFrom(clause.say(deal[clause.id]))));
  const readBoth = `        int256 price = feed.read(PRICE, h);
        int256 meter = feed.read(METER, h);
`;
  const skipFunction = `
    function _skip(uint256 h) private {
${part('promise', 'skip')}        emit Ran(h, 0);
        _next(h);
    }
`;
  const source = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

${terms.join('')}//
// Generated by aiAI. Not audited. Try it on a test network and have it reviewed before it holds real money.
//
// Prices are millionths of a dollar per MWh, energy is kWh, and money is a 6-decimal dollar token such as USDC.
// A month is ${billHours} hours. A positive amount goes to the buyer, and a negative one goes to the farm.

interface IFeed {
    function read(uint256 series, uint256 hour) external view returns (int256);
}

contract PowerAgreement {
    uint256 public constant PRICE = 1; // the feed's number for the market price
    uint256 public constant METER = 2; // the feed's number for the farm's meter
    uint256 public constant MONTH = ${billHours};
${everyPart('constants')}
    address public immutable token;
    IFeed public immutable feed;
    address public immutable buyer;
    address public immutable farm;
${ifJudge(`    address public immutable judge; // trusted by both sides, and never paid by this contract
`)}    uint256 public immutable firstHour;

    enum Status { Waiting, Live, Over }
    struct Bill {
        int256 toBuyer;
        uint256 madeAt;
${part('dispute', 'billFields')}    }
    Status public status;
    uint256 public nextHour;
    uint256 public endHour;
    int256 public running; // this month's bill so far
    Bill[] public bills;
    uint256 public paidBills;
    uint256 public unpaid; // what someone owed and couldn't cover
    uint256[2] public held; // collateral: 0 is the buyer, 1 is the farm
    uint256[2] public calledAt; // when that side was told to top up, or 0
${everyPart('state')}
    event Ran(uint256 indexed hour, int256 toBuyer);
    event Billed(uint256 indexed bill, int256 toBuyer);
    event Paid(uint256 indexed bill, int256 toBuyer);
    event TopUpNeeded(uint256 indexed side);

    constructor(address token_, address feed_, address buyer_, address farm_${ifJudge(', address judge_')}, uint256 firstHour_) {
        require(token_.code.length > 0 && feed_.code.length > 0, "not a contract");
        require(buyer_ != address(0) && farm_ != address(0) && buyer_ != farm_, "bad sides");
${ifJudge(`        require(judge_ != address(0) && judge_ != buyer_ && judge_ != farm_, "bad judge");
        judge = judge_;
`)}        token = token_;
        feed = IFeed(feed_);
        buyer = buyer_;
        farm = farm_;
        firstHour = firstHour_;
        nextHour = firstHour_;
        endHour = firstHour_ + MONTHS * MONTH;
    }

    function _side() private view returns (uint256) {
        require(msg.sender == buyer || msg.sender == farm, "only the two sides");
        return msg.sender == buyer ? 0 : 1;
    }

${part('margin', 'join')}    // Anyone can call this. It works through the hours in order, as soon as their prices and meter readings are in.
    function run(uint256 count) external {
        require(status == Status.Live, "not live");
        for (uint256 i = 0; i < count && status == Status.Live; i++) _hour(nextHour);
    }

    function _hour(uint256 h) private {
${part('storm', 'hour')}${has('missing') ? part('missing', 'read') : readBoth}        uint256 kwh = meter > 0 ? uint256(meter) : 0;
${part('promise', 'volume')}${part('most', 'volume')}${everyPart('gap')}        int256 toBuyer = (gap * int256(kwh)) / 1000;
        running += toBuyer;
        emit Ran(h, toBuyer);
        _next(h);
    }
${part('missing', 'look')}${has('storm') || has('missing') ? skipFunction : ''}
    function _next(uint256 h) private {
        nextHour = h + 1;
        if (nextHour == endHour) {
${part('exit', 'lastHour')}            _over();
        } else if ((nextHour - firstHour) % MONTH == 0) {
            _bill(MONTH);
        }
    }

    function _over() private {
        uint256 part = (nextHour - firstHour) % MONTH;
        if (part > 0 || nextHour == endHour) _bill(part == 0 ? MONTH : part);
        status = Status.Over;
    }

    function _bill(uint256 hoursInBill) private {
${has('promise') ? part('promise', 'bill') : '        require(hoursInBill > 0, "empty bill");\n'}        emit Billed(bills.length, running);
        bills.push(Bill(running, block.timestamp${part('dispute', 'billValues')}));
        running = 0;
    }

    // Anyone can call this to pay the oldest bill. The money comes out of the collateral.
    function pay() external {
        require(paidBills < bills.length, "nothing to pay");
        Bill storage b = bills[paidBills];
${part('dispute', 'pay')}        emit Paid(paidBills, b.toBuyer);
        paidBills++;
        uint256 loser = b.toBuyer > 0 ? 1 : 0;
        uint256 owed = uint256(b.toBuyer > 0 ? b.toBuyer : -b.toBuyer);
        uint256 amount = owed < held[loser] ? owed : held[loser];
        held[loser] -= amount;
        held[1 - loser] += amount;
        if (amount < owed) {
            unpaid += owed - amount;
            if (status == Status.Live) _over();
        }
        _check(0);
        _check(1);
    }

${part('margin', 'functions')}${part('dispute', 'functions')}${part('storm', 'functions')}${part('exit', 'functions')}
    // While the deal runs you can take out what you have above the starting collateral. After it's over and every bill
    // is paid, you can take everything. If the other side never joined, you can take your money back.
    function withdraw() external {
        uint256 me = _side();
        uint256 keep = status == Status.Live ? COLLATERAL : 0;
        require(status != Status.Waiting || block.timestamp / 3600 >= firstHour, "not yet");
        require(status != Status.Over || paidBills == bills.length, "bills left to pay");
        require(held[me] > keep, "nothing due");
        uint256 amount = held[me] - keep;
        held[me] = keep;
        _move(address(this), msg.sender, amount);
    }

    // Some dollar tokens return true and some return nothing. Both are fine. False is not.
    function _move(address from, address to, uint256 amount) private {
        (bool ok, bytes memory out) = token.call(
            from == address(this)
                ? abi.encodeWithSignature("transfer(address,uint256)", to, amount)
                : abi.encodeWithSignature("transferFrom(address,address,uint256)", from, to, amount)
        );
        require(ok && (out.length == 0 || abi.decode(out, (bool))), "transfer failed");
    }
}
`;
  const lines = readTags(source);
  return { code: lines.map(line => line.text + '\n').join(''), lines };
}

// How many decisions the code makes, leaving out the comments.
export const decisions = code => (code.replace(/\/\/.*/g, '').match(/\bif\b|\brequire\b|\?|\bcatch\b/g) || []).length;

/* ---- the same rules in JavaScript */
const refuse = why => ({ ok: false, why });
const accept = (extra = {}) => ({ ok: true, ...extra });
const smaller = (a, b) => (a < b ? a : b);

// The feed's numbers for the market price and the farm's meter, and how long the judge has to answer the farm.
export const PRICE = 1;
const METER = 2;
const STORM_ANSWER_TIME = 10 * DAY;
const MOST_STORM_HOURS = 30 * 24;

// Side 0 is the buyer, 1 is the farm.
const isSide = me => me === 0 || me === 1;

export function agreement(clock, feed, deal, firstHour, { billHours = 720 } = {}) {
  const { price, margin, stop, cap, most, promise, storm, dispute, missing, exit } = deal;
  const collateral = fromCents(margin.amount);
  const minimum = fromCents(margin.min);
  const state = {
    status: 'Waiting',
    nextHour: firstHour,
    endHour: firstHour + deal.size.months * billHours,
    running: 0n,
    bills: [],
    paidBills: 0,
    unpaid: 0n,
    held: [0n, 0n],
    calledAt: [0, 0],
    made: 0n,
    excused: 0,
    shortPaid: 0n,
    stormFrom: 0,
    stormTo: 0,
    stormClaimedAt: 0,
    stormAgreed: false,
    leaver: 0,
    cash: 0n,
  };

  const checkCollateral = side => {
    if (state.held[side] >= minimum) state.calledAt[side] = 0;
    else if (!state.calledAt[side]) state.calledAt[side] = clock.t;
  };
  // What the farm owes for making less than it promised.
  const damagesFor = target => {
    if (state.made >= target) return 0n;
    const damages = ((target - state.made) * fromCents(promise.rate)) / 1000n;
    return smaller(damages, fromCents(promise.cap) - state.shortPaid);
  };
  const addBill = hours => {
    const { made } = state;
    let target = 0n;
    let damages = 0n;
    if (promise) {
      target = (BigInt(promise.mwh) * 1000n * BigInt(hours - state.excused)) / BigInt(billHours);
      damages = damagesFor(target);
      state.shortPaid += damages;
      state.running += damages;
      state.made = 0n;
      state.excused = 0;
    }
    const bill = { toBuyer: state.running, madeAt: clock.t, disputed: false, ruled: false };
    state.bills.push({ ...bill, damages, target, made, hours });
    state.running = 0n;
  };
  const endDeal = () => {
    const part = (state.nextHour - firstHour) % billHours;
    if (part || state.nextHour === state.endHour) addBill(part || billHours);
    state.status = 'Over';
  };
  const nextHour = () => {
    state.nextHour++;
    if (state.nextHour === state.endHour) {
      if (state.leaver === 1) state.running -= fromCents(exit.fee);
      if (state.leaver === 2) state.running += fromCents(exit.fee);
      endDeal();
    } else if ((state.nextHour - firstHour) % billHours === 0) addBill(billHours);
  };
  // `did` lists the clauses that changed the result this hour.
  const skipHour = why => {
    const hour = state.nextHour;
    state.excused++;
    nextHour();
    return accept({ hour, skipped: why, did: { [why]: true }, toBuyer: 0n });
  };

  const sim = {
    state,
    join(me) {
      if (!isSide(me)) return refuse('only the two sides');
      if (state.status !== 'Waiting') return refuse('already started');
      if (state.held[me]) return refuse('already joined');
      if (clock.hour >= firstHour) return refuse('too late');
      state.held[me] = collateral;
      state.cash += collateral;
      if (state.held[1 - me]) state.status = 'Live';
      return accept();
    },
    // Runs one hour, and says what each clause did, for the picture on the page.
    hour() {
      if (state.status !== 'Live') return refuse('not live');
      const hour = state.nextHour;
      if (storm && hour >= state.stormFrom && hour < state.stormTo) {
        if (state.stormAgreed) return skipHour('storm');
        if (clock.t < state.stormClaimedAt + STORM_ANSWER_TIME) return refuse('waiting for the judge');
      }
      const market = feed.read(PRICE, hour);
      const reading = feed.read(METER, hour);
      if (!market.ok || !reading.ok) {
        if (!missing) return market.ok ? reading : market;
        if (clock.t < (hour + 1) * HOUR + missing * DAY) return refuse('waiting for data');
        return skipHour('missing');
      }

      const did = {};
      const meter = reading.value > 0n ? reading.value : 0n;
      let kwh = meter;
      if (promise) state.made += meter;
      if (most && kwh > BigInt(most) * 1000n) {
        kwh = BigInt(most) * 1000n;
        did.most = true;
      }
      const low = fromCents(price.low);
      const high = fromCents(price.high);
      const rawGap = market.value > high ? market.value - high : market.value < low ? market.value - low : 0n;
      let gap = rawGap;
      if (gap) did.price = true;
      if (stop !== undefined && market.value < fromCents(stop)) {
        if (gap) did.stop = true;
        gap = 0n;
      }
      if (cap && gap > fromCents(cap)) {
        gap = fromCents(cap);
        did.cap = true;
      }
      const toBuyer = (gap * kwh) / 1000n;
      state.running += toBuyer;
      nextHour();
      return accept({ hour, price: market.value, meter, kwh, rawGap, gap, toBuyer, did });
    },
    pay() {
      if (state.paidBills >= state.bills.length) return refuse('nothing to pay');
      const bill = state.bills[state.paidBills];
      if (bill.disputed) return refuse('in dispute');
      if (dispute && !bill.ruled && clock.t < bill.madeAt + dispute * DAY) return refuse('can still be disputed');
      state.paidBills++;
      const { toBuyer } = bill;
      const loser = toBuyer > 0n ? 1 : 0;
      const owed = toBuyer > 0n ? toBuyer : -toBuyer;
      const paid = smaller(owed, state.held[loser]);
      state.held[loser] -= paid;
      state.held[1 - loser] += paid;
      if (paid < owed) {
        state.unpaid += owed - paid;
        if (state.status === 'Live') endDeal();
      }
      checkCollateral(0);
      checkCollateral(1);
      return accept({ bill: state.paidBills - 1, toBuyer, short: owed - paid });
    },
    topUp(me, amount) {
      if (!isSide(me)) return refuse('only the two sides');
      if (state.status !== 'Live') return refuse('not live');
      if (amount <= 0n) return refuse('nothing sent');
      state.held[me] += amount;
      state.cash += amount;
      checkCollateral(me);
      return accept();
    },
    endForNoTopUp(me) {
      if (!isSide(me)) return refuse('only the two sides');
      const them = 1 - me;
      if (state.status !== 'Live') return refuse('not live');
      if (!state.calledAt[them]) return refuse('no top-up needed');
      if (clock.t < state.calledAt[them] + margin.days * DAY) return refuse('too early');
      const fee = smaller(state.held[them], minimum);
      state.held[them] -= fee;
      state.held[me] += fee;
      endDeal();
      return accept({ fee });
    },
    withdraw(me) {
      if (!isSide(me)) return refuse('only the two sides');
      const keep = state.status === 'Live' ? collateral : 0n;
      if (state.status === 'Waiting' && clock.hour < firstHour) return refuse('not yet');
      if (state.status === 'Over' && state.paidBills !== state.bills.length) return refuse('bills left to pay');
      if (state.held[me] <= keep) return refuse('nothing due');
      const amount = state.held[me] - keep;
      state.held[me] = keep;
      state.cash -= amount;
      return accept({ amount });
    },
  };

  if (dispute) {
    sim.dispute = me => {
      if (!isSide(me)) return refuse('only the two sides');
      if (state.paidBills >= state.bills.length) return refuse('nothing to dispute');
      const bill = state.bills.at(-1);
      if (bill.disputed || bill.ruled) return refuse('already disputed');
      if (clock.t >= bill.madeAt + dispute * DAY) return refuse('too late');
      bill.disputed = true;
      return accept();
    };
    sim.rule = (me, billNumber, toBuyer) => {
      const LIMIT = 10n ** 18n;
      if (me !== 'judge') return refuse('only the judge');
      const bill = state.bills[billNumber];
      if (!bill?.disputed) return refuse('no dispute');
      if (toBuyer <= -LIMIT || toBuyer >= LIMIT) return refuse('bad amount');
      Object.assign(bill, { disputed: false, ruled: true, toBuyer });
      return accept();
    };
  }
  if (storm) {
    sim.claimStorm = (me, from, to) => {
      if (me !== 1) return refuse('only the farm');
      if (state.status !== 'Live') return refuse('not live');
      if (state.nextHour < state.stormTo) return refuse('one storm at a time');
      if (from < state.nextHour || to <= from || to - from > MOST_STORM_HOURS) return refuse('bad hours');
      Object.assign(state, { stormFrom: from, stormTo: to, stormClaimedAt: clock.t, stormAgreed: false });
      return accept();
    };
    sim.answerStorm = (me, agreed) => {
      if (me !== 'judge') return refuse('only the judge');
      if (state.nextHour >= state.stormTo || state.stormAgreed) return refuse('nothing to answer');
      if (agreed) state.stormAgreed = true;
      else state.stormTo = state.stormFrom;
      return accept();
    };
  }
  if (exit)
    sim.leave = me => {
      if (!isSide(me)) return refuse('only the two sides');
      if (state.status !== 'Live') return refuse('not live');
      if (state.leaver) return refuse('already leaving');
      const end = clock.hour + exit.days * 24;
      if (end <= state.nextHour || end >= state.endHour) return refuse('ends sooner anyway');
      state.endHour = end;
      state.leaver = me + 1;
      return accept();
    };
  return sim;
}

/* ---- the term sheet, in the same shape as src/terms.js */
export function sheet(deal) {
  const { size, price, margin, stop, cap, most, promise, storm, dispute, missing, exit } = deal;
  const hasJudge = needsJudge(deal);
  const low = usd(price.low);
  const high = usd(price.high);
  const minimum = usd(margin.min);

  const parties = [
    ['You', 'Buy the power'],
    [`the ${size.fuel} farm`, 'Makes and sells it'],
  ];
  if (hasJudge) parties.push(['the judge', 'Decides what code can’t']);
  parties.push(['Chainlink', 'Brings in each hour’s price']);

  const breaks = [
    [
      `Someone’s collateral falls below ${minimum}`,
      `They get ${plural(margin.days, 'day')} to top up. If they do, the deal goes on.`,
      'topUp',
    ],
    [
      'They don’t top up in time',
      `The other side can end the deal and keep up to ${minimum} of what’s left.`,
      'endForNoTopUp',
    ],
    ['A bill is bigger than the collateral', 'What’s there is paid, the rest stays unpaid, and the deal ends.', 'pay'],
  ];
  if (promise)
    breaks.push([
      `The farm makes less than ${sayWhole(promise.mwh)} MWh in a month`,
      `It pays ${usd(promise.rate)} for each MWh short, until it has paid ${usd(promise.cap)} in all.`,
      '_bill',
    ]);
  if (stop !== undefined)
    breaks.push([`The market price is below ${usd(stop)}`, 'Nobody pays for that hour.', '_hour']);
  if (cap)
    breaks.push([
      'Prices spike',
      `The farm’s side stops at ${usd(cap)} per MWh. You carry anything above that.`,
      '_hour',
    ]);
  if (most)
    breaks.push(['The farm makes more than usual', `Only the first ${sayWhole(most)} MWh each hour count.`, '_hour']);
  if (storm)
    breaks.push(
      [
        'A storm stops the farm',
        'It asks for up to 30 days to be excused, for hours that haven’t run yet.',
        'claimStorm',
      ],
      [
        'The judge answers',
        'Yes, and those hours don’t count. No, or no answer in 10 days, and they do.',
        'answerStorm',
      ],
    );
  if (dispute)
    breaks.push(
      [
        'You think a bill is wrong',
        `Either side has ${plural(dispute, 'day')} to dispute the latest bill. It isn’t paid until the judge rules.`,
        'dispute',
      ],
      ['The judge rules', 'The judge’s number replaces the bill.', 'rule'],
    );
  breaks.push([
    'A price goes missing',
    missing ? `After ${plural(missing, 'day')}, that hour is skipped.` : 'Everything waits until it arrives.',
    '_hour',
  ]);
  if (exit)
    breaks.push([
      'Someone wants out',
      `${plural(exit.days, 'day')} of notice, and ${usd(exit.fee)} to the other side in the last bill.`,
      'leave',
    ]);

  const trust = ['Chainlink and CAISO, for the prices.', 'Whoever reads the meter. In this demo that’s one feed.'];
  if (hasJudge) trust.push('The judge, to be fair and to answer.');
  trust.push('The collateral. Past that, the contract can’t make anyone pay.');

  const hourly =
    price.low === price.high
      ? `Above ${low}, the farm owes you the difference on every MWh it made. Below, you owe the farm.`
      : `Above ${high}, the farm owes you the part above. Below ${low}, you owe the farm the part below. In between, nobody owes anything.`;
  const waitForDispute = dispute ? ` once the ${plural(dispute, 'day')} to dispute are up` : '';
  return {
    title: `${sayWhole(size.mw)} MW of ${size.fuel} for ${plural(size.months, 'month')}`,
    parties,
    terms: clausesIn(deal).map(clause => [clause.name, clause.law, clause.say(deal[clause.id])]),
    keep: [
      ['Both sides put in their collateral', `${usd(margin.amount)} each. The deal goes live.`, 'join'],
      ['An hour ends and its price arrives', hourly, '_hour'],
      [
        'A month ends',
        `The hours are added into one bill, and it’s paid out of the collateral${waitForDispute}.`,
        'pay',
      ],
      ['A side has more than it needs, or the deal is over', 'It can take the extra out.', 'withdraw'],
    ],
    breaks,
    trust,
  };
}
