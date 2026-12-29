// The clauses a bigger project adds to a payment that waits for approval: a vote, a late penalty, a holdback, weather days,
// a rising cost and a judge. Each is one exact sentence. A deal with any of them becomes kind "project" and gets the
// contract in this file.
import { REPORT_ADDRESSES, REPORT_FUNCTIONS, REPORT_INTERFACE, REPORT_SETUP } from './kinds/contract.js';
import { PARTY, PCT, capitalize, joinNames, parsePercent, person, personList, sameName, sayPercent } from './shared.js';
import { DAY, DUR, parseDuration, sayDuration, seconds } from './units.js';

const me = who => (who === 'You' ? 'me' : who);

// How each clause is written, what it becomes, how it's said back, and its color on the page.
const CLAUSES = {
  votes: {
    re: `(\\d+) of (${PARTY}(?:, ${PARTY})*,? and ${PARTY}) approves?`,
    read: ([, need, who]) => ({ need: Number(need), who: personList(who) }),
    say: ({ need, who }) => `${need} of ${joinNames(who.map(me))} approve.`,
    type: 'approver',
  },
  late: {
    re: `[Ee]ach payment loses ${PCT} for every (day|week|month) after (${DUR}),? up to ${PCT}`,
    read: ([, rate, unit, after, max]) => ({
      rate: parsePercent(rate),
      every: { n: 1, unit },
      after: parseDuration(after),
      max: parsePercent(max),
    }),
    say: ({ rate, every, after, max }) =>
      `Each payment loses ${sayPercent(rate)} for every ${every.unit} after ${sayDuration(after)}, up to ${sayPercent(max)}.`,
    type: 'cancel',
  },
  hold: {
    re: `[Hh]old back ${PCT} of each payment for (${DUR})`,
    read: ([, part, time]) => ({ part: parsePercent(part), for: parseDuration(time) }),
    say: hold => `Hold back ${sayPercent(hold.part)} of each payment for ${sayDuration(hold.for)}.`,
    type: 'time',
  },
  weather: {
    re: 'Each bad weather day from Chainlink adds a day to the deadlines, up to (\\d{1,4}) days',
    read: ([, max]) => ({ max: Number(max) }),
    say: ({ max }) => `Each bad weather day from Chainlink adds a day to the deadlines, up to ${max} days.`,
    type: 'time',
  },
  cost: {
    re: `If ([a-z]{2,20}) goes up more than ${PCT},? pay the extra,? up to ${PCT}`,
    read: ([, thing, over, max]) => ({ thing, over: parsePercent(over), max: parsePercent(max) }),
    say: ({ thing, over, max }) =>
      `If ${thing} goes up more than ${sayPercent(over)}, pay the extra, up to ${sayPercent(max)}.`,
    type: 'cancel',
  },
  judge: {
    re: `(${PARTY}) settles? arguments`,
    read: ([, judge]) => person(judge),
    say: judge => `${judge === 'You' ? 'I settle' : `${capitalize(judge)} settles`} arguments.`,
    type: 'approver',
  },
};

// What's locked up with each payment in case prices rise.
export const reserve = (deal, amount) => (deal.cost ? (BigInt(amount) * BigInt(deal.cost.max)) / 10000n : 0n);

const JUDGE_TIME = 30 * DAY; // how long a judge has to answer

// What Chainlink's reports are about.
const COST = 3;
const WEATHER = 4;

// Takes these sentences out of the text, leaving blanks so the main parser sees everything else where it was.
export function extras(text) {
  const found = {};
  const spans = [];
  const issues = [];
  let rest = text;
  for (const [id, clause] of Object.entries(CLAUSES)) {
    const pattern = new RegExp(`(^|[.;\\n]\\s*)(${clause.re})(?=\\s*(?:[.;\\n]|$))`, 'g');
    for (let match = pattern.exec(rest); match; match = pattern.exec(rest)) {
      const [, before, sentence] = match;
      if (id in found) issues.push('The deal covers the same thing twice.');
      found[id] = clause.read(match.slice(2));
      const start = match.index + before.length;
      const end = start + sentence.length;
      spans.push({ start, end, type: clause.type });
      rest = rest.slice(0, start) + ' '.repeat(sentence.length) + rest.slice(end);
      pattern.lastIndex = start;
    }
  }
  return { found, spans, rest, issues, any: Object.keys(found).length > 0 };
}

// Clauses that were read but don't add up.
export function problems({ payer, payee, refundAfter, votes, late, hold, weather, cost, judge }) {
  const found = [];
  if (votes) {
    const { need, who } = votes;
    if (who.length > 9) found.push('A vote can have up to nine people.');
    if (need < 1 || need > who.length)
      found.push(`You need between 1 and ${who.length} votes from ${who.length} people.`);
    if (sameName(...who)) found.push('The same person is in the vote twice.');
    if (who.some(voter => sameName(voter, payee)))
      found.push(`${payee} gets the money, so ${payee === 'You' ? 'you' : 'they'} can’t vote on it.`);
  }
  if (late) {
    if (late.rate < 1 || late.max > 10000 || late.rate > late.max)
      found.push('The late penalty has to be above 0%, and its limit has to be at least as big and no more than 100%.');
    if (seconds(late.after) >= seconds(refundAfter))
      found.push('The late penalty starts after the refund date, so it would never apply.');
    if (seconds(late.after) < 1) found.push('The late penalty needs a start.');
  }
  if (hold && (hold.part < 1 || hold.part > 5000 || seconds(hold.for) < 1))
    found.push('The holdback has to be between 0.01% and 50%, for at least some time.');
  if (weather && weather.max < 1) found.push('The extra days have to be at least one.');
  if (cost && (cost.max < 1 || cost.max > 10000))
    found.push('The extra cost has to have a limit between 0.01% and 100%.');
  if (judge && (sameName(judge, payer) || sameName(judge, payee)))
    found.push('The judge can’t be the payer or the person being paid.');
  return found;
}

export const restateExtras = deal =>
  Object.entries(CLAUSES)
    .filter(([id]) => deal[id])
    .map(([id, clause]) => clause.say(deal[id]))
    .join(' ');

/* ---- the simulator */
const refuse = why => ({ ok: false, why });
const accept = (extra = {}) => ({ ok: true, ...extra });
const partOf = (amount, percent) => (amount * BigInt(percent)) / 10000n;
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function simulateProject(deal) {
  const { payer, payee, milestones, votes, late, hold, weather, cost, judge } = deal;
  const total = milestones.reduce((sum, { amount }) => sum + BigInt(amount) + reserve(deal, amount), 0n);
  const state = {
    now: 0,
    held: 0n, // everything in the contract
    left: 0n, // the part of it still waiting on the deal
    fundedAt: null,
    paid: {},
    back: 0n,
    owed: {},
    released: milestones.map(() => false),
    votes: milestones.map(() => []), // for each step, which voters said yes
    heldPart: milestones.map(() => 0n),
    heldUntil: milestones.map(() => 0),
    refunded: false,
    frozenAt: null,
    froze: [], // which sides have used their one argument: 0 is the payer, 1 is the payee
    closed: false,
    extraDays: 0,
    rise: 0,
  };
  const voters = votes ? votes.who : [deal.approver];
  const refundDate = () => state.fundedAt + seconds(deal.refundAfter) + state.extraDays * DAY;

  const owe = (to, amount) => {
    if (amount === 0n) return;
    state.owed[to] = (state.owed[to] || 0n) + amount;
    state.left -= amount;
  };
  // The checks in the contract's `live` modifier. Returns the reason if one fails.
  const notLive = () => {
    if (state.fundedAt === null) return 'not funded';
    if (state.closed) return 'closed';
    return state.frozenAt === null ? null : 'frozen';
  };
  // What a payment approved now would lose, in hundredths of a percent. A period that has started counts in full.
  const penalty = () => {
    if (!late) return 0;
    const overdue = state.now - state.fundedAt - seconds(late.after) - state.extraDays * DAY;
    if (overdue <= 0) return 0;
    return Math.min(Math.ceil(overdue / seconds(late.every)) * late.rate, late.max);
  };
  // How much of a payment is added for a rise in price.
  const extraPart = () => (cost ? Math.min(Math.max(state.rise - cost.over, 0), cost.max) : 0);

  const sim = {
    state,
    total,
    penalty,
    end: refundDate,
    voters,
    wait(secs) {
      state.now += secs;
    },
    fund(who) {
      if (who !== payer) return refuse('only payer');
      if (state.fundedAt !== null) return refuse('already funded');
      state.fundedAt = state.now;
      state.held = total;
      state.left = total;
      return accept({ to: null, amount: total });
    },
    approve(who, step) {
      const problem = notLive();
      if (problem) return refuse(problem);
      const voter = voters.indexOf(who);
      if (voter < 0) return refuse('only approver');
      if (!milestones[step]) return refuse('no such step');
      if (state.released[step]) return refuse('already released');
      if (state.now >= refundDate()) return refuse('too late');
      if (votes) {
        const yes = state.votes[step];
        if (yes.includes(voter)) return refuse('already voted');
        yes.push(voter);
        if (yes.length < votes.need) return accept({ vote: yes.length });
      }
      state.released[step] = true;
      return release(step);
    },
    refund(who) {
      const problem = notLive();
      if (problem) return refuse(problem);
      if (who !== payer) return refuse('only payer');
      if (state.now < refundDate()) return refuse('too early');
      if (state.refunded) return refuse('already refunded');
      const amount = milestones
        .filter((_, i) => !state.released[i])
        .reduce((sum, step) => sum + BigInt(step.amount) + reserve(deal, step.amount), 0n);
      if (amount === 0n) return refuse('nothing left');
      state.refunded = true;
      owe(payer, amount);
      return accept({ to: payer, amount, credit: true });
    },
    withdraw(who) {
      const amount = state.owed[who] || 0n;
      if (amount === 0n) return refuse('nothing due');
      state.owed[who] = 0n;
      state.held -= amount;
      if (who === payer) state.back += amount;
      else state.paid[who] = (state.paid[who] || 0n) + amount;
      return accept({ to: who, amount });
    },
  };

  // Pays for one approved step: add what the cost clause allows, take off what's late, hold back a part.
  function release(step) {
    const base = BigInt(milestones[step].amount);
    const extra = partOf(base, extraPart());
    const percent = penalty();
    const cut = partOf(base + extra, percent);
    const earned = base + extra - cut;
    const keep = hold ? partOf(earned, hold.part) : 0n;
    owe(payer, cut + reserve(deal, base) - extra);
    if (hold) {
      state.heldPart[step] = keep;
      state.heldUntil[step] = state.now + seconds(hold.for);
    }
    owe(payee, earned - keep);
    return accept({ to: payee, amount: earned - keep, cut, keep, extra, penalty: percent });
  }

  if (hold)
    sim.releaseHeld = step => {
      const problem = notLive();
      if (problem) return refuse(problem);
      const amount = state.heldPart[step];
      if (!amount) return refuse('nothing due');
      if (state.now < state.heldUntil[step]) return refuse('too early');
      state.heldPart[step] = 0n;
      owe(payee, amount);
      return accept({ to: payee, amount, credit: true });
    };
  if (weather || cost) addReports(sim, deal, notLive);
  if (judge) addJudge(sim, deal, { notLive, owe });
  return sim;
}

// Chainlink's reports about the weather and the price of materials.
function addReports(sim, { weather, cost }, notLive) {
  const { state } = sim;
  const countWeather = days => {
    const extraDays = Math.min(days, weather.max);
    if (days < 0 || extraDays < state.extraDays) return refuse("the count can't go down");
    state.extraDays = extraDays;
    return accept({
      say: `Chainlink has counted ${plural(days, 'bad weather day')}. Every deadline moves ${plural(extraDays, 'day')}.`,
      branches: { 'what == 4': true },
    });
  };
  const setCost = rise => {
    state.rise = Math.max(rise, 0);
    const added = Math.min(state.rise - cost.over, cost.max);
    const effect =
      state.rise > cost.over
        ? `That adds ${sayPercent(added)} to each payment from here.`
        : `That’s inside the ${sayPercent(cost.over)} limit, so nothing changes.`;
    return accept({
      say: `Chainlink reports ${cost.thing} is ${rise < 0 ? 'down' : 'up'} ${sayPercent(Math.abs(rise))}. ${effect}`,
      branches: { 'what == 4': false },
    });
  };
  sim.onReport = (who, what, value) => {
    const problem = notLive();
    if (problem) return refuse(problem);
    if (who !== 'Chainlink') return refuse('only Chainlink');
    if (weather && what === WEATHER) return countWeather(value);
    if (cost && what === COST) return setCost(value);
    return refuse('unknown report');
  };

  sim.facts = [];
  if (weather)
    for (const more of [1, 5])
      sim.facts.push({
        label: `${more} more bad weather day${more > 1 ? 's' : ''}`,
        more,
        args: [WEATHER, more],
        lie: 0,
      });
  if (cost) {
    // One rise that's over the limit and one inside it. A lying node reports the other.
    const over = cost.over + 500;
    const inside = Math.round(cost.over / 2);
    const label = rise => `${capitalize(cost.thing)} up ${sayPercent(rise)}`;
    sim.facts.push(
      { label: label(over), args: [COST, over], lie: inside },
      { label: label(inside), args: [COST, inside], lie: over },
    );
  }
  // "5 more days" depends on how many have been counted already.
  sim.refresh = () => {
    for (const fact of sim.facts) {
      if (!fact.more) continue;
      fact.args = [WEATHER, state.extraDays + fact.more];
      fact.lie = state.extraDays;
    }
  };
  sim.tell = ([what, value]) => (what === WEATHER ? plural(value, 'bad day') : `up ${sayPercent(value)}`);
}

// Either side can stop the deal once. The judge then has 30 days to split what's left.
function addJudge(sim, { payer, payee, judge }, { notLive, owe }) {
  const { state } = sim;
  const isStopped = () => state.frozenAt !== null && !state.closed;
  sim.freeze = who => {
    const problem = notLive();
    if (problem) return refuse(problem);
    const side = [payer, payee].indexOf(who);
    if (side < 0) return refuse('only the two sides');
    if (state.froze.includes(side)) return refuse('one argument each');
    if (state.left === 0n) return refuse('nothing left');
    state.froze.push(side);
    state.frozenAt = state.now;
    return accept({ froze: true });
  };
  sim.rule = (who, toPayee) => {
    if (who !== judge) return refuse('only the judge');
    if (!isStopped()) return refuse('nothing to settle');
    if (toPayee > state.left) return refuse('more than is left');
    const rest = state.left - toPayee;
    state.closed = true;
    state.heldPart.fill(0n);
    owe(payee, toPayee);
    owe(payer, rest);
    return accept({ to: payee, amount: toPayee, rest, credit: true });
  };
  sim.unfreeze = () => {
    if (!isStopped()) return refuse('nothing to settle');
    if (state.now < state.frozenAt + JUDGE_TIME) return refuse('too early');
    state.frozenAt = null;
    return accept({ thawed: true });
  };
}

/* ---- the contract */
// Each clause adds its own lines in several places, so the contract is written in sections. Everything here is Solidity.
export function projectContract(deal, parts) {
  const { milestones, votes, late, hold, weather, cost, judge } = deal;
  const { clean, money, sendFunction, fundFunction } = parts;
  const hasReports = !!(weather || cost);
  const deadlineMove = weather ? ' + extraDays * 1 days' : '';
  const conditions = milestones.map(
    ({ when, amount }, i) => `        if (i == ${i}) return "${clean(when)}"; // ${money(amount)}`,
  );
  const notStopped = `        require(!closed, "closed");
        require(frozenAt == 0, "frozen");
`;
  return `${hasReports ? REPORT_INTERFACE.trimStart() + '\n' : ''}contract Project${hasReports ? ' is IReceiver' : ''} {
${constantLines(deal, parts)}${addressLines(deal, parts)}
${stateLines(deal, parts)}
${constructorCode(deal, parts)}
    modifier live() {
        require(fundedAt != 0, "not funded");
${judge ? notStopped : ''}        _;
    }

    // The condition for each step, in the words of the deal. The contract can't check these. People do.
    function condition(uint256 i) external pure returns (string memory) {
${conditions.join('\n')}
        revert("no such step");
    }

${fundFunction.replace('fundedAt = block.timestamp;', 'fundedAt = block.timestamp;\n        left = TOTAL;')}

${late ? penaltyFunction(late, deadlineMove) : ''}${approveFunction(deal, deadlineMove)}${votes ? voterFunction(votes) : ''}${hold ? releaseHeldFunction(milestones.length) : ''}${cost ? COST_FUNCTIONS : ''}${hasReports ? reportFunction(deal) + REPORT_FUNCTIONS : ''}
    // After the refund date the payer can take back whatever was never approved.
    function refund() external live {
        require(msg.sender == payer, "only payer");
        require(block.timestamp >= fundedAt + REFUND_AFTER${deadlineMove}, "too early");
        require(!refunded, "already refunded");
        uint256 amount;
        for (uint256 i = 0; i < ${milestones.length}; i++) if (!released[i]) amount += amounts[i]${cost ? ' + reserve(i)' : ''};
        require(amount > 0, "nothing left");
        refunded = true;
        _owe(payer, amount);
    }
${judge ? JUDGE_FUNCTIONS : ''}
    function _owe(address to, uint256 amount) private {
        left -= amount;
        owed[to] += amount;
    }

    // Each person takes their own money out. If one person's wallet refuses it, nobody else's payment gets stuck.
    function withdraw() external {
        uint256 amount = owed[msg.sender];
        require(amount > 0, "nothing due");
        owed[msg.sender] = 0;
        _send(msg.sender, amount);
    }
${sendFunction}
}
`;
}

// Each line on its own row, with a line break after every one.
const lines = (...rows) => rows.map(row => row + '\n').join('');

function constantLines({ refundAfter, votes, late, hold, weather, cost, judge }, { total, money }) {
  const constant = (name, value, note) => `    uint256 public constant ${name} = ${value};${note ? ` // ${note}` : ''}`;
  const time = (name, duration) => constant(name, seconds(duration), `${sayDuration(duration)}, in seconds`);
  const part = (name, value) => constant(name, value, `${sayPercent(value)}, in hundredths of a percent`);
  const rows = [constant('TOTAL', total, money(total)), time('REFUND_AFTER', refundAfter)];
  if (votes) rows.push(constant('VOTES_NEEDED', votes.need, `out of ${votes.who.length}`));
  if (late)
    rows.push(
      time('LATE_AFTER', late.after),
      constant('LATE_EVERY', seconds(late.every), `one ${late.every.unit}, in seconds`),
      part('LATE_RATE', late.rate),
      constant('LATE_MOST', late.max, sayPercent(late.max)),
    );
  if (hold) rows.push(part('HOLD_PART', hold.part), time('HOLD_TIME', hold.for));
  if (judge) rows.push(constant('JUDGE_TIME', JUDGE_TIME, '30 days to answer, in seconds'));
  if (weather) rows.push(constant('MOST_EXTRA_DAYS', weather.max));
  if (cost)
    rows.push(
      constant('COST_LIMIT', cost.over, `${cost.thing} can rise ${sayPercent(cost.over)} before it counts`),
      constant('COST_MOST', cost.max, `at most ${sayPercent(cost.max)} more on each payment`),
    );
  return lines(...rows);
}

function addressLines({ payer, payee, approver, votes, weather, cost, judge }, { clean, tokenAddress }) {
  const address = (name, who) => `    address public immutable ${name}; // ${clean(who)}`;
  const approvers = votes
    ? `    address[${votes.who.length}] public voters; // ${votes.who.map(clean).join(', ')}`
    : address('approver', approver);
  const rows = [address('payer', payer), address('payee', payee), approvers];
  if (judge) rows.push(address('judge', judge));
  return lines(...rows) + (weather || cost ? REPORT_ADDRESSES : '') + (tokenAddress && lines(tokenAddress.slice(1)));
}

function stateLines({ milestones, votes, hold, weather, cost, judge }, { numberArray }) {
  const count = milestones.length;
  const rows = [
    `    uint256[${count}] public amounts = ${numberArray(milestones.map(({ amount }) => amount))};`,
    `    bool[${count}] public released;`,
  ];
  if (votes)
    rows.push(
      `    uint256[${count}] public votes;`,
      '    mapping(uint256 => mapping(uint256 => bool)) public voted; // step, voter',
    );
  if (hold) rows.push(`    uint256[${count}] public heldPart;`, `    uint256[${count}] public heldUntil;`);
  rows.push('    mapping(address => uint256) public owed; // ready to be taken out');
  if (weather) rows.push('    uint256 public extraDays; // bad weather days so far');
  if (cost) rows.push('    uint256 public costRise; // how far the price has risen, in hundredths of a percent');
  rows.push(
    '    uint256 public left; // still waiting on the deal',
    '    uint256 public fundedAt;',
    '    bool public refunded;',
  );
  if (judge)
    rows.push(
      '    uint256 public frozenAt;',
      '    bool[2] public froze; // each side can stop the deal once: 0 is the payer, 1 is the payee',
      '    bool public closed;',
    );
  rows.push(
    '',
    '    event Approved(uint256 indexed step, uint256 toPayee, uint256 backToPayer, uint256 heldBack);',
    '    event Sent(address indexed to, uint256 amount);',
  );
  return lines(...rows);
}

function constructorCode({ payer, approver, votes, weather, cost, judge }, { isEth, tokenSetup }) {
  const parameters = ['address payer_', 'address payee_'];
  let setApprovers = '        approver = payer_;';
  if (votes) {
    const count = votes.who.length;
    parameters.push(`address[${count}] memory voters_`);
    setApprovers = `        for (uint256 i = 0; i < ${count}; i++) {
            require(voters_[i] != address(0) && voters_[i] != payee_, "bad voter");
            for (uint256 k = 0; k < i; k++) require(voters_[k] != voters_[i], "same voter twice");
        }
        voters = voters_;`;
  } else if (approver !== payer) {
    parameters.push('address approver_');
    setApprovers = `        require(approver_ != address(0), "bad address");
        approver = approver_;`;
  }
  if (judge) parameters.push('address judge_');
  if (!isEth) parameters.push('address token_');
  if (weather || cost) parameters.push('address forwarder_', 'address workflowOwner_');
  const setJudge = `        require(judge_ != address(0) && judge_ != payer_ && judge_ != payee_, "bad judge");
        judge = judge_;
`;
  return `    constructor(${parameters.join(', ')}) {
        require(payer_ != address(0) && payee_ != address(0) && payer_ != payee_, "bad address");
        payer = payer_;
        payee = payee_;
${setApprovers}
${judge ? setJudge : ''}${isEth ? '' : tokenSetup.slice(1) + '\n'}${weather || cost ? REPORT_SETUP : ''}    }
`;
}

const penaltyFunction = ({ every }, deadlineMove) =>
  `    // How much a payment loses if it's approved now, in hundredths of a percent. A ${every.unit} that has started counts.
    function penalty() public view returns (uint256) {
        uint256 time = block.timestamp - fundedAt;
        uint256 start = LATE_AFTER${deadlineMove};
        if (time <= start) return 0;
        uint256 loss = ((time - start + LATE_EVERY - 1) / LATE_EVERY) * LATE_RATE;
        return loss < LATE_MOST ? loss : LATE_MOST;
    }

`;

function approveFunction({ milestones, votes, late, hold, cost }, deadlineMove) {
  const checkSender = votes
    ? '        uint256 who = _voter(msg.sender);'
    : '        require(msg.sender == approver, "only approver");';
  const countVote = `        require(!voted[i][who], "already voted");
        voted[i][who] = true;
        votes[i]++;
        if (votes[i] < VOTES_NEEDED) return;
`;
  const addExtra = `        uint256 spare = reserve(i);
        uint256 extra = (amount * extraPart()) / 10000;
        amount += extra;
`;
  const holdBack = `        heldPart[i] = held;
        heldUntil[i] = block.timestamp + HOLD_TIME;
`;
  const payBack = `        _owe(payer, cut${cost ? ' + spare - extra' : ''});\n`;
  return `    function approve(uint256 i) external live {
${checkSender}
        require(i < ${milestones.length}, "no such step");
        require(!released[i], "already released");
        require(block.timestamp < fundedAt + REFUND_AFTER${deadlineMove}, "too late");
${votes ? countVote : ''}        released[i] = true;
        uint256 amount = amounts[i];
${cost ? addExtra : ''}        uint256 cut = ${late ? '(amount * penalty()) / 10000' : '0'};
        uint256 held = ${hold ? '((amount - cut) * HOLD_PART) / 10000' : '0'};
${hold ? holdBack : ''}        emit Approved(i, amount - cut - held, cut, held);
${late || cost ? payBack : ''}        _owe(payee, amount - cut - held);
    }
`;
}

const voterFunction = ({ who }) => `
    function _voter(address a) private view returns (uint256) {
        for (uint256 i = 0; i < ${who.length}; i++) if (voters[i] == a) return i;
        revert("only approver");
    }
`;

const releaseHeldFunction = stepCount => `
    // Once the holdback time is up, anyone can release that part to the payee.
    function releaseHeld(uint256 i) external live {
        require(i < ${stepCount} && heldPart[i] > 0, "nothing due");
        require(block.timestamp >= heldUntil[i], "too early");
        uint256 amount = heldPart[i];
        heldPart[i] = 0;
        _owe(payee, amount);
    }
`;

const COST_FUNCTIONS = `
    // Locked up with each payment in case the price rises. What isn't needed goes back.
    function reserve(uint256 i) public view returns (uint256) {
        return (amounts[i] * COST_MOST) / 10000;
    }

    function extraPart() public view returns (uint256) {
        if (costRise <= COST_LIMIT) return 0;
        uint256 part = costRise - COST_LIMIT;
        return part < COST_MOST ? part : COST_MOST;
    }
`;

function reportFunction({ weather, cost }) {
  const weatherNote = weather ? ' Report 4 is the number of bad weather days so far.' : '';
  const costNote = cost ? ` Report 3 is how far ${cost.thing} has risen since the start.` : '';
  const countDays = `        if (what == 4) {
            uint256 count = value > int256(MOST_EXTRA_DAYS) ? MOST_EXTRA_DAYS : uint256(value);
            require(value >= 0 && count >= extraDays, "the count can't go down");
            extraDays = count;
            return;
        }
`;
  const setCost = `        require(what == 3, "unknown report");
        costRise = value > 0 ? uint256(value) : 0;
`;
  return `
    // Facts from outside the blockchain.${weatherNote}${costNote}
    function onReport(bytes calldata metadata, bytes calldata report) external live {
        _fromChainlink(metadata);
        (uint256 what, int256 value) = abi.decode(report, (uint256, int256));
${weather ? countDays : ''}${cost ? setCost : '        revert("unknown report");\n'}    }
`;
}

const JUDGE_FUNCTIONS = `
    // Either side can stop everything, once, and call in the judge.
    function freeze() external live {
        require(msg.sender == payer || msg.sender == payee, "only the two sides");
        uint256 side = msg.sender == payer ? 0 : 1;
        require(!froze[side], "one argument each");
        require(left > 0, "nothing left");
        froze[side] = true;
        frozenAt = block.timestamp;
    }

    // The judge splits what's left between the two sides, and that ends the deal.
    function rule(uint256 toPayee) external {
        require(msg.sender == judge, "only the judge");
        require(frozenAt != 0 && !closed, "nothing to settle");
        require(toPayee <= left, "more than is left");
        closed = true;
        uint256 back = left - toPayee;
        _owe(payee, toPayee);
        _owe(payer, back);
    }

    // A judge who never answers can't lock the money up forever.
    function unfreeze() external {
        require(frozenAt != 0 && !closed, "nothing to settle");
        require(block.timestamp >= frozenAt + JUDGE_TIME, "too early");
        frozenAt = 0;
    }
`;
