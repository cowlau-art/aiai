// The four clauses a bigger project adds to a payment that waits for approval: a vote, a late penalty, a holdback and a
// judge. Each is one exact sentence. A deal with any of them becomes kind "project" and gets the contract in this file.
import { DUR, parseDuration, sayDuration, sayMoney, seconds } from './units.js';

export const NAME =
    '(?:[Tt]he [a-z]+|[Mm]y [a-z]+|me|I|(?!(?:Pay|Refund|Hold|Each|And|Then|Or|If|When)\\b)[A-Z][\\w’-]*(?: [A-Z][\\w’-]*)?)',
  PCT = '(\\d+(?:\\.\\d{1,2})?)\\s?%';
const who = s => (/^(?:me|I)$/.test(s) ? 'You' : s.replace(/^(?:my|the) /i, 'the ')),
  bps = s => Math.round(Number(s) * 100),
  pct = b => `${b / 100}%`,
  low = s => (s === 'You' ? 'me' : s);
const list = a => a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const CLAUSES = {
  votes: [
    `(\\d+) of (${NAME}(?:, ${NAME})*,? and ${NAME}) approves?`,
    m => ({ need: Number(m[1]), who: m[2].split(/,? and |, /).map(who) }),
    v => `${v.need} of ${list(v.who.map(low))} approve.`,
  ],
  late: [
    `[Ee]ach payment loses ${PCT} for every (day|week|month) after (${DUR}),? up to ${PCT}`,
    m => ({ rate: bps(m[1]), every: { n: 1, unit: m[2] }, after: parseDuration(m[3]), max: bps(m[4]) }),
    v =>
      `Each payment loses ${pct(v.rate)} for every ${v.every.unit} after ${sayDuration(v.after)}, up to ${pct(v.max)}.`,
  ],
  hold: [
    `[Hh]old back ${PCT} of each payment for (${DUR})`,
    m => ({ part: bps(m[1]), for: parseDuration(m[2]) }),
    v => `Hold back ${pct(v.part)} of each payment for ${sayDuration(v.for)}.`,
  ],
  weather: [
    'Each bad weather day from Chainlink adds a day to the deadlines, up to (\\d{1,4}) days',
    m => ({ max: Number(m[1]) }),
    v => `Each bad weather day from Chainlink adds a day to the deadlines, up to ${v.max} days.`,
  ],
  cost: [
    `If ([a-z]{2,20}) goes up more than ${PCT},? pay the extra,? up to ${PCT}`,
    m => ({ thing: m[1], over: bps(m[2]), max: bps(m[3]) }),
    v => `If ${v.thing} goes up more than ${pct(v.over)}, pay the extra, up to ${pct(v.max)}.`,
  ],
  judge: [
    `(${NAME}) settles? arguments`,
    m => who(m[1]),
    v => `${v === 'You' ? 'I settle' : v[0].toUpperCase() + v.slice(1) + ' settles'} arguments.`,
  ],
};
export const reserve = (d, a) => (d.cost ? (BigInt(a) * BigInt(d.cost.max)) / 10000n : 0n); // locked up in case prices rise
export const ANSWER = 30 * 86400; // how long a judge has

// Takes these sentences out of the text, leaving blanks so the main parser sees everything else where it was.
export function extras(text) {
  const found = {},
    spans = [],
    issues = [];
  let rest = text;
  for (const [id, [re, read]] of Object.entries(CLAUSES)) {
    const r = new RegExp(`(^|[.;\\n]\\s*)(${re})(?=\\s*(?:[.;\\n]|$))`, 'g');
    let m;
    while ((m = r.exec(rest))) {
      if (id in found) issues.push('The deal covers the same thing twice.');
      found[id] = read(m.slice(2));
      const at = m.index + m[1].length,
        n = m[2].length;
      spans.push({
        start: at,
        end: at + n,
        type: id === 'votes' || id === 'judge' ? 'approver' : id === 'late' || id === 'cost' ? 'cancel' : 'time',
      });
      rest = rest.slice(0, at) + ' '.repeat(n) + rest.slice(at + n);
      r.lastIndex = at;
    }
  }
  return { found, spans, rest, issues, any: Object.keys(found).length > 0 };
}
export function problems(d) {
  const out = [],
    same = (a, b) => a.toLowerCase() === b.toLowerCase(),
    v = d.votes,
    l = d.late,
    h = d.hold;
  if (v) {
    if (v.who.length > 9) out.push('A vote can have up to nine people.');
    if (v.need < 1 || v.need > v.who.length)
      out.push(`You need between 1 and ${v.who.length} votes from ${v.who.length} people.`);
    if (new Set(v.who.map(x => x.toLowerCase())).size < v.who.length) out.push('The same person is in the vote twice.');
    if (v.who.some(x => same(x, d.payee)))
      out.push(`${d.payee} gets the money, so ${d.payee === 'You' ? 'you' : 'they'} can’t vote on it.`);
  }
  if (l) {
    if (l.rate < 1 || l.max > 10000 || l.rate > l.max)
      out.push('The late penalty has to be above 0%, and its limit has to be at least as big and no more than 100%.');
    if (seconds(l.after) >= seconds(d.refundAfter))
      out.push('The late penalty starts after the refund date, so it would never apply.');
    if (seconds(l.after) < 1) out.push('The late penalty needs a start.');
  }
  if (h && (h.part < 1 || h.part > 5000 || seconds(h.for) < 1))
    out.push('The holdback has to be between 0.01% and 50%, for at least some time.');
  if (d.weather && d.weather.max < 1) out.push('The extra days have to be at least one.');
  if (d.cost && (d.cost.max < 1 || d.cost.max > 10000))
    out.push('The extra cost has to have a limit between 0.01% and 100%.');
  if (d.judge && [d.payer, d.payee].some(x => same(x, d.judge)))
    out.push('The judge can’t be the payer or the person being paid.');
  return out;
}
export const restateExtras = d =>
  Object.entries(CLAUSES)
    .filter(([id]) => d[id])
    .map(([id, [, , say]]) => say(d[id]))
    .join(' ');

/* ---- the simulator */
export function simulateProject(d) {
  const total = d.milestones.reduce((a, s) => a + BigInt(s.amount) + reserve(d, s.amount), 0n),
    n = d.milestones.length;
  const S = {
    now: 0,
    held: 0n,
    left: 0n,
    fundedAt: null,
    paid: {},
    back: 0n,
    owed: {},
    released: Array(n).fill(false),
    votes: d.milestones.map(() => []),
    heldPart: Array(n).fill(0n),
    heldUntil: Array(n).fill(0),
    refunded: false,
    frozenAt: null,
    froze: [],
    closed: false,
    extraDays: 0,
    rise: 0,
  };
  const no = why => ({ ok: false, why }),
    yes = (x = {}) => ({ ok: true, ...x }),
    voters = d.votes ? d.votes.who : [d.approver],
    end = () => S.fundedAt + seconds(d.refundAfter) + S.extraDays * 86400;
  const owe = (to, x) => {
      if (x > 0n) {
        S.owed[to] = (S.owed[to] || 0n) + x;
        S.left -= x;
      }
    },
    live = () => (S.fundedAt === null ? 'not funded' : S.closed ? 'closed' : S.frozenAt !== null ? 'frozen' : '');
  const penalty = () => {
    if (!d.late) return 0;
    const t = S.now - S.fundedAt - seconds(d.late.after) - S.extraDays * 86400;
    return t <= 0 ? 0 : Math.min(Math.ceil(t / seconds(d.late.every)) * d.late.rate, d.late.max);
  };
  const M = {
    state: S,
    total,
    penalty,
    end,
    voters,
    wait: s => {
      S.now += s;
    },
    fund(w) {
      if (w !== d.payer) return no('only payer');
      if (S.fundedAt !== null) return no('already funded');
      S.fundedAt = S.now;
      S.left = S.held = total;
      return yes({ to: null, amount: total });
    },
    approve(w, i) {
      const l = live();
      if (l) return no(l);
      const v = voters.indexOf(w);
      if (v < 0) return no('only approver');
      if (!d.milestones[i]) return no('no such step');
      if (S.released[i]) return no('already released');
      if (S.now >= end()) return no('too late');
      if (d.votes) {
        if (S.votes[i].includes(v)) return no('already voted');
        S.votes[i].push(v);
        if (S.votes[i].length < d.votes.need) return yes({ vote: S.votes[i].length });
      }
      S.released[i] = true;
      let x = BigInt(d.milestones[i].amount);
      const spare = reserve(d, x),
        extra = d.cost ? (x * BigInt(Math.min(Math.max(S.rise - d.cost.over, 0), d.cost.max))) / 10000n : 0n;
      x += extra;
      const p = penalty(),
        cut = (x * BigInt(p)) / 10000n;
      owe(d.payer, cut + spare - extra);
      x -= cut;
      const keep = d.hold ? (x * BigInt(d.hold.part)) / 10000n : 0n;
      if (d.hold) {
        S.heldPart[i] = keep;
        S.heldUntil[i] = S.now + seconds(d.hold.for);
      }
      owe(d.payee, x - keep);
      return yes({ to: d.payee, amount: x - keep, cut, keep, extra, penalty: p });
    },
    refund(w) {
      const l = live();
      if (l) return no(l);
      if (w !== d.payer) return no('only payer');
      if (S.now < end()) return no('too early');
      if (S.refunded) return no('already refunded');
      const x = d.milestones.reduce((a, s, i) => (S.released[i] ? a : a + BigInt(s.amount) + reserve(d, s.amount)), 0n);
      if (x === 0n) return no('nothing left');
      S.refunded = true;
      owe(d.payer, x);
      return yes({ to: d.payer, amount: x, credit: true });
    },
    withdraw(w) {
      const x = S.owed[w] || 0n;
      if (x === 0n) return no('nothing due');
      S.owed[w] = 0n;
      S.held -= x;
      if (w === d.payer) S.back += x;
      else S.paid[w] = (S.paid[w] || 0n) + x;
      return yes({ to: w, amount: x });
    },
  };
  if (d.hold)
    M.releaseHeld = i => {
      const l = live();
      if (l) return no(l);
      if (!S.heldPart[i]) return no('nothing due');
      if (S.now < S.heldUntil[i]) return no('too early');
      const x = S.heldPart[i];
      S.heldPart[i] = 0n;
      owe(d.payee, x);
      return yes({ to: d.payee, amount: x, credit: true });
    };
  if (d.weather || d.cost) {
    M.onReport = (w, what, v) => {
      const l = live();
      if (l) return no(l);
      if (w !== 'Chainlink') return no('only Chainlink');
      if (d.weather && what === 4) {
        if (v < 0 || Math.min(v, d.weather.max) < S.extraDays) return no("the count can't go down");
        S.extraDays = Math.min(v, d.weather.max);
        return yes({
          say: `Chainlink has counted ${v} bad weather day${v === 1 ? '' : 's'}. Every deadline moves ${S.extraDays} day${S.extraDays === 1 ? '' : 's'}.`,
          if: { 'what == 4': true },
          stop: true,
        });
      }
      if (!d.cost || what !== 3) return no('unknown report');
      S.rise = Math.max(v, 0);
      return yes({
        say: `Chainlink reports ${d.cost.thing} is ${v < 0 ? 'down' : 'up'} ${pct(Math.abs(v))}. ${S.rise > d.cost.over ? `That adds ${pct(Math.min(S.rise - d.cost.over, d.cost.max))} to each payment from here.` : `That’s inside the ${pct(d.cost.over)} limit, so nothing changes.`}`,
        if: { 'what == 4': false },
      });
    };
    M.facts = [
      ...(d.weather
        ? [1, 5].map(n => ({ label: `${n} more bad weather day${n > 1 ? 's' : ''}`, more: n, args: [4, n], lie: 0 }))
        : []),
      ...(d.cost
        ? [d.cost.over + 500, Math.round(d.cost.over / 2)].map((v, i, a) => ({
            label: `${d.cost.thing[0].toUpperCase() + d.cost.thing.slice(1)} up ${pct(v)}`,
            args: [3, v],
            lie: a[1 - i],
          }))
        : []),
    ];
    M.refresh = () =>
      M.facts.forEach(f => {
        if (f.more) {
          f.args = [4, S.extraDays + f.more];
          f.lie = S.extraDays;
        }
      });
    M.tell = a => (a[0] === 4 ? `${a[1]} bad day${a[1] === 1 ? '' : 's'}` : `up ${pct(a[1])}`);
  }
  if (d.judge) {
    M.freeze = w => {
      const i = w === d.payer ? 0 : w === d.payee ? 1 : -1;
      const l = live();
      if (l) return no(l);
      if (i < 0) return no('only the two sides');
      if (S.froze.includes(i)) return no('one argument each');
      if (S.left === 0n) return no('nothing left');
      S.froze.push(i);
      S.frozenAt = S.now;
      return yes({ froze: true });
    };
    M.rule = (w, x) => {
      if (w !== d.judge) return no('only the judge');
      if (S.frozenAt === null || S.closed) return no('nothing to settle');
      if (x > S.left) return no('more than is left');
      const back = S.left - x;
      S.closed = true;
      S.heldPart.fill(0n);
      owe(d.payee, x);
      owe(d.payer, back);
      return yes({ to: d.payee, amount: x, rest: back, credit: true });
    };
    M.unfreeze = () => {
      if (S.frozenAt === null || S.closed) return no('nothing to settle');
      if (S.now < S.frozenAt + ANSWER) return no('too early');
      S.frozenAt = null;
      return yes({ thawed: true });
    };
  }
  return M;
}

/* ---- the contract */
export function projectBody(d, { $, clean, eth, total, token, send, fundHead }) {
  const n = d.milestones.length,
    v = d.votes,
    l = d.late,
    h = d.hold,
    j = d.judge,
    w = d.weather,
    k = d.cost,
    V = v?.who.length,
    on = (x, s) => (x ? s : ''),
    own = v || d.approver !== d.payer;
  const O = w || k,
    more = on(w, ' + extraDays * 1 days');
  return `${on(
    O,
    `// How Chainlink hands a fact to a contract: its forwarder checks the network's signatures, then calls onReport.
interface IReceiver {
    function onReport(bytes calldata metadata, bytes calldata report) external;
}

`,
  )}contract Project${on(O, ' is IReceiver')} {
    uint256 public constant TOTAL = ${total}; // ${$(total)}
    uint256 public constant REFUND_AFTER = ${seconds(d.refundAfter)}; // ${sayDuration(d.refundAfter)}, in seconds
${on(
  v,
  `    uint256 public constant VOTES_NEEDED = ${v?.need}; // out of ${V}
`,
)}${on(
    l,
    `    uint256 public constant LATE_AFTER = ${l && seconds(l.after)}; // ${l && sayDuration(l.after)}, in seconds
    uint256 public constant LATE_EVERY = ${l && seconds(l.every)}; // one ${l?.every.unit}, in seconds
    uint256 public constant LATE_RATE = ${l?.rate}; // ${l && pct(l.rate)}, in hundredths of a percent
    uint256 public constant LATE_MOST = ${l?.max}; // ${l && pct(l.max)}
`,
  )}${on(
    h,
    `    uint256 public constant HOLD_PART = ${h?.part}; // ${h && pct(h.part)}, in hundredths of a percent
    uint256 public constant HOLD_TIME = ${h && seconds(h.for)}; // ${h && sayDuration(h.for)}, in seconds
`,
  )}${on(
    j,
    `    uint256 public constant JUDGE_TIME = ${ANSWER}; // 30 days to answer, in seconds
`,
  )}${on(
    w,
    `    uint256 public constant MOST_EXTRA_DAYS = ${w?.max};
`,
  )}${on(
    k,
    `    uint256 public constant COST_LIMIT = ${k?.over}; // ${k && `${k.thing} can rise ${pct(k.over)} before it counts`}
    uint256 public constant COST_MOST = ${k?.max}; // ${k && `at most ${pct(k.max)} more on each payment`}
`,
  )}    address public immutable payer; // ${clean(d.payer)}
    address public immutable payee; // ${clean(d.payee)}
${v ? `    address[${V}] public voters; // ${v.who.map(clean).join(', ')}` : `    address public immutable approver; // ${clean(d.approver)}`}
${on(
  j,
  `    address public immutable judge; // ${clean(j || '')}
`,
)}${on(
    O,
    `    address public immutable forwarder; // Chainlink's contract, different on each blockchain
    address public immutable workflowOwner; // anyone can send through the forwarder, so check whose workflow it is
`,
  )}${token.trimStart() ? token.replace(/^\n/, '') + '\n' : ''}
    uint256[${n}] public amounts = [uint256(${d.milestones[0].amount})${d.milestones
      .slice(1)
      .map(s => ', ' + s.amount)
      .join('')}];
    bool[${n}] public released;
${on(
  v,
  `    uint256[${n}] public votes;
    mapping(uint256 => mapping(uint256 => bool)) public voted; // step, voter
`,
)}${on(
    h,
    `    uint256[${n}] public heldPart;
    uint256[${n}] public heldUntil;
`,
  )}    mapping(address => uint256) public owed; // ready to be taken out
${on(w, '    uint256 public extraDays; // bad weather days so far\n')}${on(k, '    uint256 public costRise; // how far the price has risen, in hundredths of a percent\n')}    uint256 public left; // still waiting on the deal
    uint256 public fundedAt;
    bool public refunded;
${on(
  j,
  `    uint256 public frozenAt;
    bool[2] public froze; // each side can stop the deal once: 0 is the payer, 1 is the payee
    bool public closed;
`,
)}
    event Approved(uint256 indexed step, uint256 toPayee, uint256 backToPayer, uint256 heldBack);
    event Sent(address indexed to, uint256 amount);

    constructor(address payer_, address payee_${v ? `, address[${V}] memory voters_` : own ? ', address approver_' : ''}${on(j, ', address judge_')}${eth ? '' : ', address token_'}${on(O, ', address forwarder_, address workflowOwner_')}) {
        require(payer_ != address(0) && payee_ != address(0) && payer_ != payee_, "bad address");
        payer = payer_;
        payee = payee_;
${
  v
    ? `        for (uint256 i = 0; i < ${V}; i++) {
            require(voters_[i] != address(0) && voters_[i] != payee_, "bad voter");
            for (uint256 k = 0; k < i; k++) require(voters_[k] != voters_[i], "same voter twice");
        }
        voters = voters_;`
    : own
      ? `        require(approver_ != address(0), "bad address");
        approver = approver_;`
      : '        approver = payer_;'
}
${on(
  j,
  `        require(judge_ != address(0) && judge_ != payer_ && judge_ != payee_, "bad judge");
        judge = judge_;
`,
)}${
    eth
      ? ''
      : `        require(token_.code.length > 0, "token is not a contract");
        token = token_;
`
  }${on(
    O,
    `        require(forwarder_ != address(0) && workflowOwner_ != address(0), "bad address");
        forwarder = forwarder_;
        workflowOwner = workflowOwner_;
`,
  )}    }

    modifier live() {
        require(fundedAt != 0, "not funded");
${on(
  j,
  `        require(!closed, "closed");
        require(frozenAt == 0, "frozen");
`,
)}        _;
    }

    // The condition for each step, in the words of the deal. The contract can't check these. People do.
    function condition(uint256 i) external pure returns (string memory) {
${d.milestones.map((s, i) => `        if (i == ${i}) return "${clean(s.when)}"; // ${$(s.amount)}`).join('\n')}
        revert("no such step");
    }

${fundHead.replace('fundedAt = block.timestamp;', 'fundedAt = block.timestamp;\n        left = TOTAL;')}

${on(
  l,
  `    // How much a payment loses if it's approved now, in hundredths of a percent. A ${l?.every.unit} that has started counts.
    function penalty() public view returns (uint256) {
        uint256 time = block.timestamp - fundedAt;
        uint256 start = LATE_AFTER${more};
        if (time <= start) return 0;
        uint256 loss = ((time - start + LATE_EVERY - 1) / LATE_EVERY) * LATE_RATE;
        return loss < LATE_MOST ? loss : LATE_MOST;
    }

`,
)}    function approve(uint256 i) external live {
${
  v
    ? `        uint256 who = _voter(msg.sender);
`
    : `        require(msg.sender == approver, "only approver");
`
}        require(i < ${n}, "no such step");
        require(!released[i], "already released");
        require(block.timestamp < fundedAt + REFUND_AFTER${more}, "too late");
${on(
  v,
  `        require(!voted[i][who], "already voted");
        voted[i][who] = true;
        votes[i]++;
        if (votes[i] < VOTES_NEEDED) return;
`,
)}        released[i] = true;
        uint256 amount = amounts[i];
${on(
  k,
  `        uint256 spare = reserve(i);
        uint256 extra = (amount * extraPart()) / 10000;
        amount += extra;
`,
)}        uint256 cut = ${l ? '(amount * penalty()) / 10000' : '0'};
        uint256 held = ${h ? '((amount - cut) * HOLD_PART) / 10000' : '0'};
${on(
  h,
  `        heldPart[i] = held;
        heldUntil[i] = block.timestamp + HOLD_TIME;
`,
)}        emit Approved(i, amount - cut - held, cut, held);
${on(
  l || k,
  `        _owe(payer, cut${on(k, ' + spare - extra')});
`,
)}        _owe(payee, amount - cut - held);
    }
${on(
  v,
  `
    function _voter(address a) private view returns (uint256) {
        for (uint256 i = 0; i < ${V}; i++) if (voters[i] == a) return i;
        revert("only approver");
    }
`,
)}${on(
    h,
    `
    // Once the holdback time is up, anyone can release that part to the payee.
    function releaseHeld(uint256 i) external live {
        require(i < ${n} && heldPart[i] > 0, "nothing due");
        require(block.timestamp >= heldUntil[i], "too early");
        uint256 amount = heldPart[i];
        heldPart[i] = 0;
        _owe(payee, amount);
    }
`,
  )}${on(
    k,
    `
    // Locked up with each payment in case the price rises. What isn't needed goes back.
    function reserve(uint256 i) public view returns (uint256) {
        return (amounts[i] * COST_MOST) / 10000;
    }

    function extraPart() public view returns (uint256) {
        if (costRise <= COST_LIMIT) return 0;
        uint256 part = costRise - COST_LIMIT;
        return part < COST_MOST ? part : COST_MOST;
    }
`,
  )}${on(
    O,
    `
    // Facts from outside the blockchain.${on(w, ' Report 4 is the number of bad weather days so far.')}${on(k, ` Report 3 is how far ${k?.thing} has risen since the start.`)}
    function onReport(bytes calldata metadata, bytes calldata report) external live {
        _fromChainlink(metadata);
        (uint256 what, int256 value) = abi.decode(report, (uint256, int256));
${on(
  w,
  `        if (what == 4) {
            uint256 count = value > int256(MOST_EXTRA_DAYS) ? MOST_EXTRA_DAYS : uint256(value);
            require(value >= 0 && count >= extraDays, "the count can't go down");
            extraDays = count;
            return;
        }
`,
)}${
      k
        ? `        require(what == 3, "unknown report");
        costRise = value > 0 ? uint256(value) : 0;
`
        : `        revert("unknown report");
`
    }    }

    // The metadata is the workflow's id (32 bytes), its name (10), then its owner (20).
    function _fromChainlink(bytes calldata metadata) private view {
        require(msg.sender == forwarder, "only Chainlink");
        require(metadata.length >= 62 && address(bytes20(metadata[42:62])) == workflowOwner, "not our workflow");
    }

    // Chainlink's forwarder asks this before it delivers.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == type(IReceiver).interfaceId || id == 0x01ffc9a7;
    }
`,
  )}
    // After the refund date the payer can take back whatever was never approved.
    function refund() external live {
        require(msg.sender == payer, "only payer");
        require(block.timestamp >= fundedAt + REFUND_AFTER${more}, "too early");
        require(!refunded, "already refunded");
        uint256 amount;
        for (uint256 i = 0; i < ${n}; i++) if (!released[i]) amount += amounts[i]${on(k, ' + reserve(i)')};
        require(amount > 0, "nothing left");
        refunded = true;
        _owe(payer, amount);
    }
${on(
  j,
  `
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
`,
)}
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
${send}
}
`;
}
