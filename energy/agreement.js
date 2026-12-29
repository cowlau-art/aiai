// A power agreement with up to ten clauses. Exact sentences in, then a contract holding only the clauses that were asked for.
// parse() reads the sentences, restate() writes them back, solidity() writes the contract, and agreement() plays the same
// rules in JavaScript. test/agreement.test.js runs random deals through the contract and the model and compares every step.
const MONEY = '\\$(\\d[\\d,]*(?:\\.\\d{1,2})?(?: ?(?:k|million))?)',
  NUM = '(\\d[\\d,]*)',
  MW = 'MWh';
const int = s => Number(s.replace(/,/g, ''));
const cents = s => {
  const m = /^([\d,]+(?:\.\d+)?) ?(k|million)?$/i.exec(s);
  return Math.round(Number(m[1].replace(/,/g, '')) * (!m[2] ? 1 : /k/i.test(m[2]) ? 1e3 : 1e6) * 100);
};
export const usd = c =>
  (c < 0 ? '−$' : '$') +
  (Math.abs(c) / 100).toLocaleString('en-US', c % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
const n0 = x => x.toLocaleString('en-US'),
  days = n => `${n} day${n === 1 ? '' : 's'}`;

// Each clause: how it's written, what it becomes, how it's said back, and what a lawyer would call it.
export const CLAUSES = [
  {
    id: 'size',
    name: 'What you’re buying',
    law: 'Contract quantity and term',
    re: `(?:I |We )?buy ${NUM} MW of (wind|solar) for ${NUM} months?`,
    read: m => ({ mw: int(m[1]), fuel: m[2].toLowerCase(), months: int(m[3]) }),
    say: x => `Buy ${n0(x.mw)} MW of ${x.fuel} for ${x.months} month${x.months === 1 ? '' : 's'}.`,
    bad: x =>
      x.mw < 1 || x.mw > 1000
        ? 'The size has to be between 1 and 1,000 MW.'
        : x.months < 1 || x.months > 12
          ? 'This runs on one year of prices, so pick 1 to 12 months.'
          : '',
  },
  {
    id: 'price',
    name: 'The price',
    law: 'Fixed price or collar',
    re: `the price (?:is fixed at ${MONEY}|stays between ${MONEY} and ${MONEY})`,
    read: m => (m[1] ? { low: cents(m[1]), high: cents(m[1]) } : { low: cents(m[2]), high: cents(m[3]) }),
    say: x =>
      x.low === x.high
        ? `The price is fixed at ${usd(x.low)}.`
        : `The price stays between ${usd(x.low)} and ${usd(x.high)}.`,
    bad: x =>
      x.low > x.high ? 'The low price is above the high price.' : x.high > 1e6 ? 'Keep the price under $10,000.' : '',
  },
  {
    id: 'stop',
    name: 'Negative prices',
    law: 'Negative price suspension',
    re: `nobody pays when the market price is below ${MONEY}`,
    read: m => cents(m[1]),
    say: x => `Nobody pays when the market price is below ${usd(x)}.`,
    bad: x => (x > 1e6 ? 'Keep that price under $10,000.' : ''),
  },
  {
    id: 'cap',
    name: 'A limit on what the farm pays',
    law: 'Liability cap per MWh',
    re: `the farm never pays more than ${MONEY} per ${MW}`,
    read: m => cents(m[1]),
    say: x => `The farm never pays more than ${usd(x)} per MWh.`,
    bad: x => (x < 1 || x > 1e6 ? 'That limit has to be between $0.01 and $10,000.' : ''),
  },
  {
    id: 'most',
    name: 'A limit on volume',
    law: 'Maximum hourly quantity',
    re: `only the first ${NUM} ${MW} each hour count`,
    read: m => int(m[1]),
    say: x => `Only the first ${n0(x)} MWh each hour count.`,
    bad: x => (x < 1 || x > 10000 ? 'The hourly limit has to be between 1 and 10,000 MWh.' : ''),
  },
  {
    id: 'promise',
    name: 'Promised output',
    law: 'Output guarantee with liquidated damages',
    re: `the farm promises ${NUM} ${MW} a month,? or pays ${MONEY} for each ${MW} short,? up to ${MONEY} in total`,
    read: m => ({ mwh: int(m[1]), rate: cents(m[2]), cap: cents(m[3]) }),
    say: x =>
      `The farm promises ${n0(x.mwh)} MWh a month, or pays ${usd(x.rate)} for each MWh short, up to ${usd(x.cap)} in total.`,
    bad: x =>
      x.mwh < 1 || x.mwh > 1e6 || x.rate < 1 || x.rate > 1e6 || x.cap < 1 || x.cap > 1e12
        ? 'Those promised amounts are out of range.'
        : '',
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
    re: `either side can dispute a bill for ${NUM} days?,? and the judge decides`,
    read: m => int(m[1]),
    say: x => `Either side can dispute a bill for ${days(x)}, and the judge decides.`,
    bad: x => (x < 1 || x > 60 ? 'The time to dispute has to be 1 to 60 days.' : ''),
  },
  {
    id: 'missing',
    name: 'Missing prices',
    law: 'Market disruption fallback',
    re: `if a price is missing for ${NUM} days?,? that hour doesn[’']t count`,
    read: m => int(m[1]),
    say: x => `If a price is missing for ${days(x)}, that hour doesn’t count.`,
    bad: x => (x < 1 || x > 60 ? 'The wait for a missing price has to be 1 to 60 days.' : ''),
  },
  {
    id: 'exit',
    name: 'Leaving early',
    law: 'Early termination for convenience',
    re: `either side can leave with ${NUM} (?:day[’']s|days[’']) notice and a ${MONEY} fee`,
    read: m => ({ days: int(m[1]), fee: cents(m[2]) }),
    say: x => `Either side can leave with ${days(x.days)}’${x.days === 1 ? 's' : ''} notice and a ${usd(x.fee)} fee.`,
    bad: x =>
      x.days < 1 || x.days > 180 ? 'Notice has to be 1 to 180 days.' : x.fee > 1e12 ? 'That fee is out of range.' : '',
  },
  {
    id: 'margin',
    name: 'Collateral',
    law: 'Credit support',
    re: `each side leaves ${MONEY},? and tops up within ${NUM} days? if it falls below ${MONEY}`,
    read: m => ({ amount: cents(m[1]), days: int(m[2]), min: cents(m[3]) }),
    say: x => `Each side leaves ${usd(x.amount)}, and tops up within ${days(x.days)} if it falls below ${usd(x.min)}.`,
    bad: x =>
      x.min < 1 || x.min > x.amount || x.amount > 1e12
        ? 'The minimum has to be above zero and no more than the starting amount.'
        : x.days < 1 || x.days > 60
          ? 'The time to top up has to be 1 to 60 days.'
          : '',
  },
];
const byId = Object.fromEntries(CLAUSES.map(c => [c.id, c]));
const EVERY = /[.!]\s+|[.!]$|\n+|;\s*/;

export function parse(input) {
  const text = String(input).normalize('NFKC').replace(/\s+/g, ' ').trim(),
    issues = [],
    deal = {},
    say = (level, t, fixes) => issues.push({ level, text: t, ...(fixes ? { fixes } : {}) });
  if (!text) return { deal: null, ok: false, issues: [{ level: 'error', text: 'Type a deal to start.' }] };
  if (text.length > 2000)
    return { deal: null, ok: false, issues: [{ level: 'error', text: 'Keep it under 2,000 characters.' }] };
  for (const s of text
    .split(EVERY)
    .map(x => x.trim())
    .filter(Boolean)) {
    const c = CLAUSES.find(c => new RegExp(`^${c.re}$`, 'i').test(s));
    if (!c) {
      say('error', `I don’t know what to do with “${s}”.`);
      continue;
    }
    if (c.id in deal) {
      say('error', `The deal covers this twice: “${s}”.`);
      continue;
    }
    deal[c.id] = c.read(new RegExp(`^${c.re}$`, 'i').exec(s));
    const bad = c.bad?.(deal[c.id]);
    if (bad) say('error', bad);
  }
  if (!deal.size)
    say('question', 'How much power, and for how long?', [
      { label: '100 MW of wind for a year', append: ' Buy 100 MW of wind for 12 months.' },
      { label: '50 MW of solar for 6 months', append: ' Buy 50 MW of solar for 6 months.' },
    ]);
  if (!deal.price)
    say('question', 'What price do you want?', [
      { label: 'Fixed at $35', append: ' The price is fixed at $35.' },
      { label: 'Between $25 and $50', append: ' The price stays between $25 and $50.' },
    ]);
  if (!deal.margin)
    say('question', 'How much should each side leave as collateral? Without it, nothing backs the promise.', [
      {
        label: '$4 million each',
        append: ' Each side leaves $4,000,000, and tops up within 3 days if it falls below $2,000,000.',
      },
      {
        label: '$500,000 each',
        append: ' Each side leaves $500,000, and tops up within 3 days if it falls below $250,000.',
      },
    ]);
  return { deal, ok: !issues.length, issues };
}
export const restate = d =>
  CLAUSES.filter(c => c.id in d)
    .map(c => c.say(d[c.id]))
    .join(' ');
export const needsJudge = d => !!(d.storm || d.dispute);

/* ---- the contract. Lines that belong to a clause are tagged, so the page can light them up as they run. */
export function solidity(d, { billHours = 720 } = {}) {
  const on = id => id in d,
    T = (id, s) => (on(id) ? `\u0001${id}\u0002${s}\u0001\u0002` : ''),
    E = (id, yes, no) => (on(id) ? T(id, yes) : no),
    u = c => BigInt(c) * 10000n,
    judge = needsJudge(d),
    J = s => (judge ? s : '');
  const src = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

${CLAUSES.filter(c => on(c.id))
  .map(c => T(c.id, wrap(c.say(d[c.id]))))
  .join('')}//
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
${T(
  'size',
  `    uint256 public constant MONTHS = ${d.size.months};
`,
)}${T(
    'price',
    `    int256 public constant LOW = ${u(d.price.low)};
    int256 public constant HIGH = ${u(d.price.high)};
`,
  )}${T(
    'stop',
    `    int256 public constant STOP_BELOW = ${u(d.stop ?? 0)};
`,
  )}${T(
    'cap',
    `    int256 public constant FARM_PAYS_AT_MOST = ${u(d.cap ?? 0)};
`,
  )}${T(
    'most',
    `    uint256 public constant MOST_PER_HOUR = ${(d.most ?? 0) * 1000};
`,
  )}${T(
    'promise',
    `    uint256 public constant PROMISED = ${(d.promise?.mwh ?? 0) * 1000}; // kWh a month
    uint256 public constant SHORT_RATE = ${u(d.promise?.rate ?? 0)};
    uint256 public constant SHORT_LIMIT = ${u(d.promise?.cap ?? 0)};
`,
  )}${T(
    'dispute',
    `    uint256 public constant DISPUTE_TIME = ${d.dispute} days;
`,
  )}${T(
    'missing',
    `    uint256 public constant MISSING_AFTER = ${d.missing} days;
`,
  )}${T(
    'exit',
    `    uint256 public constant NOTICE = ${(d.exit?.days ?? 0) * 24}; // hours
    int256 public constant EXIT_FEE = ${u(d.exit?.fee ?? 0)};
`,
  )}${T(
    'margin',
    `    uint256 public constant COLLATERAL = ${u(d.margin.amount)};
    uint256 public constant MINIMUM = ${u(d.margin.min)};
    uint256 public constant TOP_UP_TIME = ${d.margin.days} days;
`,
  )}
    address public immutable token;
    IFeed public immutable feed;
    address public immutable buyer;
    address public immutable farm;
${J(`    address public immutable judge; // trusted by both sides, and never paid by this contract
`)}    uint256 public immutable firstHour;

    enum Status { Waiting, Live, Over }
    struct Bill {
        int256 toBuyer;
        uint256 madeAt;
${T(
  'dispute',
  `        bool disputed;
        bool ruled;
`,
)}    }
    Status public status;
    uint256 public nextHour;
    uint256 public endHour;
    int256 public running; // this month's bill so far
    Bill[] public bills;
    uint256 public paidBills;
    uint256 public unpaid; // what someone owed and couldn't cover
    uint256[2] public held; // collateral: 0 is the buyer, 1 is the farm
    uint256[2] public calledAt; // when that side was told to top up, or 0
${
  on('promise')
    ? T(
        'promise',
        `    uint256 public made; // kWh this month
    uint256 public excused; // hours this month that don't count
    uint256 public shortPaid; // damages charged so far
`,
      )
    : ''
}${T(
    'storm',
    `    uint256 public stormFrom;
    uint256 public stormTo;
    uint256 public stormClaimedAt;
    bool public stormAgreed;
`,
  )}${T(
    'exit',
    `    uint256 public leaver; // 1 for the buyer, 2 for the farm
`,
  )}
    event Ran(uint256 indexed hour, int256 toBuyer);
    event Billed(uint256 indexed bill, int256 toBuyer);
    event Paid(uint256 indexed bill, int256 toBuyer);
    event TopUpNeeded(uint256 indexed side);

    constructor(address token_, address feed_, address buyer_, address farm_${J(', address judge_')}, uint256 firstHour_) {
        require(token_.code.length > 0 && feed_.code.length > 0, "not a contract");
        require(buyer_ != address(0) && farm_ != address(0) && buyer_ != farm_, "bad sides");
${J(`        require(judge_ != address(0) && judge_ != buyer_ && judge_ != farm_, "bad judge");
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

${T(
  'margin',
  `    // Both sides put in their collateral before the first hour. The second one in starts the deal.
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
)}    // Anyone can call this. It works through the hours in order, as soon as their prices and meter readings are in.
    function run(uint256 count) external {
        require(status == Status.Live, "not live");
        for (uint256 i = 0; i < count && status == Status.Live; i++) _hour(nextHour);
    }

    function _hour(uint256 h) private {
${T(
  'storm',
  `        if (h >= stormFrom && h < stormTo) {
            // The judge gets ten days to answer the farm. No answer means the hours count.
            require(stormAgreed || block.timestamp >= stormClaimedAt + 10 days, "waiting for the judge");
            if (stormAgreed) return _skip(h);
        }
`,
)}${E(
    'missing',
    `        (bool here, int256 price, int256 meter) = _look(h);
        if (!here) {
            require(block.timestamp >= (h + 1) * 3600 + MISSING_AFTER, "waiting for data");
            return _skip(h);
        }
`,
    `        int256 price = feed.read(PRICE, h);
        int256 meter = feed.read(METER, h);
`,
  )}        uint256 kwh = meter > 0 ? uint256(meter) : 0;
${T(
  'promise',
  `        made += kwh;
`,
)}${T(
    'most',
    `        if (kwh > MOST_PER_HOUR) kwh = MOST_PER_HOUR;
`,
  )}${T(
    'price',
    `        int256 gap = price > HIGH ? price - HIGH : price < LOW ? price - LOW : int256(0);
`,
  )}${T(
    'stop',
    `        if (price < STOP_BELOW) gap = 0;
`,
  )}${T(
    'cap',
    `        if (gap > FARM_PAYS_AT_MOST) gap = FARM_PAYS_AT_MOST;
`,
  )}        int256 toBuyer = (gap * int256(kwh)) / 1000;
        running += toBuyer;
        emit Ran(h, toBuyer);
        _next(h);
    }
${T(
  'missing',
  `
    function _look(uint256 h) private view returns (bool, int256, int256) {
        try feed.read(PRICE, h) returns (int256 price) {
            try feed.read(METER, h) returns (int256 meter) {
                return (true, price, meter);
            } catch {}
        } catch {}
        return (false, 0, 0);
    }
`,
)}${
    on('storm') || on('missing')
      ? `
    function _skip(uint256 h) private {
${T(
  'promise',
  `        excused++;
`,
)}        emit Ran(h, 0);
        _next(h);
    }
`
      : ''
  }
    function _next(uint256 h) private {
        nextHour = h + 1;
        if (nextHour == endHour) {
${T(
  'exit',
  `            if (leaver == 1) running -= EXIT_FEE;
            if (leaver == 2) running += EXIT_FEE;
`,
)}            _over();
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
${E(
  'promise',
  `        uint256 target = (PROMISED * (hoursInBill - excused)) / MONTH;
        if (made < target) {
            uint256 damages = ((target - made) * SHORT_RATE) / 1000;
            if (damages > SHORT_LIMIT - shortPaid) damages = SHORT_LIMIT - shortPaid;
            shortPaid += damages;
            running += int256(damages);
        }
        made = 0;
        excused = 0;
`,
  `        require(hoursInBill > 0, "empty bill");
`,
)}        emit Billed(bills.length, running);
        bills.push(Bill(running, block.timestamp${T('dispute', ', false, false')}));
        running = 0;
    }

    // Anyone can call this to pay the oldest bill. The money comes out of the collateral.
    function pay() external {
        require(paidBills < bills.length, "nothing to pay");
        Bill storage b = bills[paidBills];
${T(
  'dispute',
  `        require(!b.disputed, "in dispute");
        require(b.ruled || block.timestamp >= b.madeAt + DISPUTE_TIME, "can still be disputed");
`,
)}        emit Paid(paidBills, b.toBuyer);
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

${T(
  'margin',
  `    function _check(uint256 who) private {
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
)}${T(
    'dispute',
    `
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
  )}${T(
    'storm',
    `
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
  )}${T(
    'exit',
    `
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
  )}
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
  const lines = [],
    stack = [];
  let cur = '';
  for (const part of src.split(/(\u0001[a-z]*\u0002|\n)/)) {
    const m = /^\u0001([a-z]*)\u0002$/.exec(part);
    if (m) {
      if (m[1]) stack.push(m[1]);
      else stack.pop();
    } else if (part === '\n') {
      lines.push({ text: cur, clause: lines.tag || '' });
      cur = '';
      lines.tag = '';
    } else if (part) {
      cur += part;
      if (part.trim() && !lines.tag) lines.tag = stack.at(-1) || '';
    }
  }
  return { code: lines.map(l => l.text).join('\n') + '\n', lines };
}
const wrap = s =>
  s
    .replace(/[’]/g, "'")
    .split(' ')
    .reduce(
      (l, w) => {
        (l.at(-1) + ' ' + w).length > 112 ? l.push('// ' + w) : (l[l.length - 1] += ' ' + w);
        return l;
      },
      ['//'],
    )
    .join('\n') + '\n';
export const decisions = code => (code.replace(/\/\/.*/g, '').match(/\bif\b|\brequire\b|\?|\bcatch\b/g) || []).length;

/* ---- the same rules in JavaScript */
const no = why => ({ ok: false, why }),
  yes = (x = {}) => ({ ok: true, ...x }),
  u = c => BigInt(c) * 10000n,
  min = (a, b) => (a < b ? a : b);
export function agreement(clk, fd, d, firstHour, { billHours = 720 } = {}) {
  const S = {
    status: 'Waiting',
    nextHour: firstHour,
    endHour: firstHour + d.size.months * billHours,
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
  const LOW = u(d.price.low),
    HIGH = u(d.price.high),
    COLL = u(d.margin.amount),
    MIN = u(d.margin.min),
    side = me => me === 0 || me === 1;
  const check = w => {
    if (S.held[w] >= MIN) S.calledAt[w] = 0;
    else if (!S.calledAt[w]) S.calledAt[w] = clk.t;
  };
  const bill = hours => {
    let damages = 0n,
      target = 0n;
    const made = S.made;
    if (d.promise) {
      target = (BigInt(d.promise.mwh) * 1000n * BigInt(hours - S.excused)) / BigInt(billHours);
      if (S.made < target) {
        damages = min(((target - S.made) * u(d.promise.rate)) / 1000n, u(d.promise.cap) - S.shortPaid);
        S.shortPaid += damages;
        S.running += damages;
      }
      S.made = 0n;
      S.excused = 0;
    }
    S.bills.push({ toBuyer: S.running, madeAt: clk.t, disputed: false, ruled: false, damages, target, made, hours });
    S.running = 0n;
  };
  const over = () => {
    const part = (S.nextHour - firstHour) % billHours;
    if (part || S.nextHour === S.endHour) bill(part || billHours);
    S.status = 'Over';
  };
  const next = () => {
    S.nextHour++;
    if (S.nextHour === S.endHour) {
      if (S.leaver === 1) S.running -= u(d.exit.fee);
      if (S.leaver === 2) S.running += u(d.exit.fee);
      over();
    } else if ((S.nextHour - firstHour) % billHours === 0) bill(billHours);
  };
  const M = {
    state: S,
    join(me) {
      if (!side(me)) return no('only the two sides');
      if (S.status !== 'Waiting') return no('already started');
      if (S.held[me]) return no('already joined');
      if (clk.hour >= firstHour) return no('too late');
      S.held[me] = COLL;
      S.cash += COLL;
      if (S.held[1 - me]) S.status = 'Live';
      return yes();
    },
    // Runs one hour, and says what each clause did, for the picture on the page.
    hour() {
      if (S.status !== 'Live') return no('not live');
      const h = S.nextHour,
        did = {},
        skip = why => {
          S.excused++;
          next();
          return yes({ hour: h, skipped: why, did, toBuyer: 0n });
        };
      if (d.storm && h >= S.stormFrom && h < S.stormTo) {
        if (!S.stormAgreed && clk.t < S.stormClaimedAt + 10 * 86400) return no('waiting for the judge');
        if (S.stormAgreed) {
          did.storm = true;
          return skip('storm');
        }
      }
      const p = fd.read(1, h),
        m = fd.read(2, h);
      if (!p.ok || !m.ok) {
        if (!d.missing) return p.ok ? m : p;
        if (clk.t < (h + 1) * 3600 + d.missing * 86400) return no('waiting for data');
        did.missing = true;
        return skip('missing');
      }
      const price = p.value,
        meter = m.value > 0n ? m.value : 0n;
      let kwh = meter;
      if (d.promise) S.made += meter;
      if (d.most && kwh > BigInt(d.most) * 1000n) {
        kwh = BigInt(d.most) * 1000n;
        did.most = true;
      }
      let gap = price > HIGH ? price - HIGH : price < LOW ? price - LOW : 0n;
      const first = gap;
      if (gap) did.price = true;
      if ('stop' in d && price < u(d.stop)) {
        if (gap) did.stop = true;
        gap = 0n;
      }
      if (d.cap && gap > u(d.cap)) {
        gap = u(d.cap);
        did.cap = true;
      }
      const toBuyer = (gap * kwh) / 1000n;
      S.running += toBuyer;
      next();
      return yes({ hour: h, price, meter, kwh, first, gap, toBuyer, did });
    },
    pay() {
      if (S.paidBills >= S.bills.length) return no('nothing to pay');
      const b = S.bills[S.paidBills];
      if (d.dispute) {
        if (b.disputed) return no('in dispute');
        if (!b.ruled && clk.t < b.madeAt + d.dispute * 86400) return no('can still be disputed');
      }
      S.paidBills++;
      const loser = b.toBuyer > 0n ? 1 : 0,
        owed = b.toBuyer > 0n ? b.toBuyer : -b.toBuyer,
        amount = min(owed, S.held[loser]);
      S.held[loser] -= amount;
      S.held[1 - loser] += amount;
      if (amount < owed) {
        S.unpaid += owed - amount;
        if (S.status === 'Live') over();
      }
      check(0);
      check(1);
      return yes({ bill: S.paidBills - 1, toBuyer: b.toBuyer, short: owed - amount });
    },
    topUp(me, x) {
      if (!side(me)) return no('only the two sides');
      if (S.status !== 'Live') return no('not live');
      if (x <= 0n) return no('nothing sent');
      S.held[me] += x;
      S.cash += x;
      check(me);
      return yes();
    },
    endForNoTopUp(me) {
      if (!side(me)) return no('only the two sides');
      const them = 1 - me;
      if (S.status !== 'Live') return no('not live');
      if (!S.calledAt[them]) return no('no top-up needed');
      if (clk.t < S.calledAt[them] + d.margin.days * 86400) return no('too early');
      const fee = min(S.held[them], MIN);
      S.held[them] -= fee;
      S.held[me] += fee;
      over();
      return yes({ fee });
    },
    withdraw(me) {
      if (!side(me)) return no('only the two sides');
      const keep = S.status === 'Live' ? COLL : 0n;
      if (S.status === 'Waiting' && clk.hour < firstHour) return no('not yet');
      if (S.status === 'Over' && S.paidBills !== S.bills.length) return no('bills left to pay');
      if (S.held[me] <= keep) return no('nothing due');
      const x = S.held[me] - keep;
      S.held[me] = keep;
      S.cash -= x;
      return yes({ amount: x });
    },
  };
  if (d.dispute) {
    M.dispute = me => {
      if (!side(me)) return no('only the two sides');
      if (S.paidBills >= S.bills.length) return no('nothing to dispute');
      const b = S.bills.at(-1);
      if (b.disputed || b.ruled) return no('already disputed');
      if (clk.t >= b.madeAt + d.dispute * 86400) return no('too late');
      b.disputed = true;
      return yes();
    };
    M.rule = (me, i, x) => {
      if (me !== 'judge') return no('only the judge');
      if (!S.bills[i]?.disputed) return no('no dispute');
      if (!(x > -(10n ** 18n) && x < 10n ** 18n)) return no('bad amount');
      Object.assign(S.bills[i], { disputed: false, ruled: true, toBuyer: x });
      return yes();
    };
  }
  if (d.storm) {
    M.claimStorm = (me, a, b) => {
      if (me !== 1) return no('only the farm');
      if (S.status !== 'Live') return no('not live');
      if (S.nextHour < S.stormTo) return no('one storm at a time');
      if (!(a >= S.nextHour && b > a && b - a <= 720)) return no('bad hours');
      Object.assign(S, { stormFrom: a, stormTo: b, stormClaimedAt: clk.t, stormAgreed: false });
      return yes();
    };
    M.answerStorm = (me, agreed) => {
      if (me !== 'judge') return no('only the judge');
      if (!(S.nextHour < S.stormTo && !S.stormAgreed)) return no('nothing to answer');
      if (agreed) S.stormAgreed = true;
      else S.stormTo = S.stormFrom;
      return yes();
    };
  }
  if (d.exit)
    M.leave = me => {
      if (!side(me)) return no('only the two sides');
      if (S.status !== 'Live') return no('not live');
      if (S.leaver) return no('already leaving');
      const end = clk.hour + d.exit.days * 24;
      if (!(end > S.nextHour && end < S.endHour)) return no('ends sooner anyway');
      S.endHour = end;
      S.leaver = me + 1;
      return yes();
    };
  return M;
}

/* ---- the term sheet, in the same shape as src/terms.js */
export function sheet(d) {
  const p = d.price,
    m = d.margin,
    fixed = p.low === p.high,
    j = needsJudge(d),
    farm = `the ${d.size.fuel} farm`;
  return {
    title: `${n0(d.size.mw)} MW of ${d.size.fuel} for ${d.size.months} month${d.size.months === 1 ? '' : 's'}`,
    parties: [
      ['You', 'Buy the power'],
      [farm, 'Makes and sells it'],
      ...(j ? [['the judge', 'Decides what code can’t']] : []),
      ['Chainlink', 'Brings in each hour’s price'],
    ],
    terms: CLAUSES.filter(c => c.id in d).map(c => [c.name, c.law, c.say(d[c.id])]),
    keep: [
      ['Both sides put in their collateral', `${usd(m.amount)} each. The deal goes live.`, 'join'],
      [
        'An hour ends and its price arrives',
        fixed
          ? `Above ${usd(p.low)}, the farm owes you the difference on every MWh it made. Below, you owe the farm.`
          : `Above ${usd(p.high)}, the farm owes you the part above. Below ${usd(p.low)}, you owe the farm the part below. In between, nobody owes anything.`,
        '_hour',
      ],
      [
        'A month ends',
        `The hours are added into one bill, and it’s paid out of the collateral${d.dispute ? ` once the ${days(d.dispute)} to dispute are up` : ''}.`,
        'pay',
      ],
      ['A side has more than it needs, or the deal is over', 'It can take the extra out.', 'withdraw'],
    ],
    breaks: [
      [
        `Someone’s collateral falls below ${usd(m.min)}`,
        `They get ${days(m.days)} to top up. If they do, the deal goes on.`,
        'topUp',
      ],
      [
        'They don’t top up in time',
        `The other side can end the deal and keep up to ${usd(m.min)} of what’s left.`,
        'endForNoTopUp',
      ],
      [
        'A bill is bigger than the collateral',
        'What’s there is paid, the rest stays unpaid, and the deal ends.',
        'pay',
      ],
      ...(d.promise
        ? [
            [
              `The farm makes less than ${n0(d.promise.mwh)} MWh in a month`,
              `It pays ${usd(d.promise.rate)} for each MWh short, until it has paid ${usd(d.promise.cap)} in all.`,
              '_bill',
            ],
          ]
        : []),
      ...('stop' in d ? [[`The market price is below ${usd(d.stop)}`, 'Nobody pays for that hour.', '_hour']] : []),
      ...(d.cap
        ? [['Prices spike', `The farm’s side stops at ${usd(d.cap)} per MWh. You carry anything above that.`, '_hour']]
        : []),
      ...(d.most
        ? [['The farm makes more than usual', `Only the first ${n0(d.most)} MWh each hour count.`, '_hour']]
        : []),
      ...(d.storm
        ? [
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
          ]
        : []),
      ...(d.dispute
        ? [
            [
              'You think a bill is wrong',
              `Either side has ${days(d.dispute)} to dispute the latest bill. It isn’t paid until the judge rules.`,
              'dispute',
            ],
            ['The judge rules', 'The judge’s number replaces the bill.', 'rule'],
          ]
        : []),
      d.missing
        ? ['A price goes missing', `After ${days(d.missing)}, that hour is skipped.`, '_hour']
        : ['A price goes missing', 'Everything waits until it arrives.', '_hour'],
      ...(d.exit
        ? [
            [
              'Someone wants out',
              `${days(d.exit.days)} of notice, and ${usd(d.exit.fee)} to the other side in the last bill.`,
              'leave',
            ],
          ]
        : []),
    ],
    trust: [
      'Chainlink and CAISO, for the prices.',
      'Whoever reads the meter. In this demo that’s one feed.',
      ...(j ? ['The judge, to be fair and to answer.'] : []),
      'The collateral. Past that, the contract can’t make anyone pay.',
    ],
  };
}
