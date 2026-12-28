// The four clauses a bigger project adds to a payment that waits for approval: a vote, a late penalty, a holdback and a
// judge. Each is one exact sentence. A deal with any of them becomes kind "project" and gets the contract in this file.
import { DUR, parseDuration, sayDuration, sayMoney, seconds } from './units.js';

const NAME = '(?:[Tt]he [a-z]+|[Mm]y [a-z]+|me|I|(?!(?:Pay|Refund|Hold|Each|And|Then|Or|If|When)\\b)[A-Z][\\w’-]*(?: [A-Z][\\w’-]*)?)', PCT = '(\\d+(?:\\.\\d{1,2})?)\\s?%';
const who = s => /^(?:me|I)$/.test(s) ? 'You' : s.replace(/^(?:my|the) /i, 'the '), bps = s => Math.round(Number(s) * 100), pct = b => `${b / 100}%`, low = s => s === 'You' ? 'me' : s;
const list = a => a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const CLAUSES = {
  votes: [`(\\d+) of (${NAME}(?:, ${NAME})*,? and ${NAME}) approves?`, m => ({ need: Number(m[1]), who: m[2].split(/,? and |, /).map(who) }), v => `${v.need} of ${list(v.who.map(low))} approve.`],
  late: [`[Ee]ach payment loses ${PCT} for every (day|week|month) after (${DUR}),? up to ${PCT}`, m => ({ rate: bps(m[1]), every: { n: 1, unit: m[2] }, after: parseDuration(m[3]), max: bps(m[4]) }), v => `Each payment loses ${pct(v.rate)} for every ${v.every.unit} after ${sayDuration(v.after)}, up to ${pct(v.max)}.`],
  hold: [`[Hh]old back ${PCT} of each payment for (${DUR})`, m => ({ part: bps(m[1]), for: parseDuration(m[2]) }), v => `Hold back ${pct(v.part)} of each payment for ${sayDuration(v.for)}.`],
  judge: [`(${NAME}) settles? arguments`, m => who(m[1]), v => `${v === 'You' ? 'I settle' : v[0].toUpperCase() + v.slice(1) + ' settles'} arguments.`],
};
export const ANSWER = 30 * 86400; // how long a judge has

// Takes these sentences out of the text, leaving blanks so the main parser sees everything else where it was.
export function extras(text) {
  const found = {}, spans = [], issues = []; let rest = text;
  for (const [id, [re, read]] of Object.entries(CLAUSES)) {
    const r = new RegExp(`(^|[.;\\n]\\s*)(${re})(?=\\s*(?:[.;\\n]|$))`, 'g'); let m;
    while ((m = r.exec(rest))) {
      if (id in found) issues.push('The deal covers the same thing twice.');
      found[id] = read(m.slice(2)); const at = m.index + m[1].length, n = m[2].length; spans.push({ start: at, end: at + n, type: id === 'votes' || id === 'judge' ? 'approver' : id === 'late' ? 'cancel' : 'time' }); rest = rest.slice(0, at) + ' '.repeat(n) + rest.slice(at + n); r.lastIndex = at;
    }
  }
  return { found, spans, rest, issues, any: Object.keys(found).length > 0 };
}
export function problems(d) {
  const out = [], same = (a, b) => a.toLowerCase() === b.toLowerCase(), v = d.votes, l = d.late, h = d.hold;
  if (v) { if (v.who.length > 9) out.push('A vote can have up to nine people.'); if (v.need < 1 || v.need > v.who.length) out.push(`You need between 1 and ${v.who.length} votes from ${v.who.length} people.`); if (new Set(v.who.map(x => x.toLowerCase())).size < v.who.length) out.push('The same person is in the vote twice.'); if (v.who.some(x => same(x, d.payee))) out.push(`${d.payee} gets the money, so ${d.payee === 'You' ? 'you' : 'they'} can’t vote on it.`); }
  if (l) { if (l.rate < 1 || l.max > 10000 || l.rate > l.max) out.push('The late penalty has to be above 0%, and its limit has to be at least as big and no more than 100%.'); if (seconds(l.after) >= seconds(d.refundAfter)) out.push('The late penalty starts after the refund date, so it would never apply.'); if (seconds(l.after) < 1) out.push('The late penalty needs a start.'); }
  if (h && (h.part < 1 || h.part > 5000 || seconds(h.for) < 1)) out.push('The holdback has to be between 0.01% and 50%, for at least some time.');
  if (d.judge && [d.payer, d.payee].some(x => same(x, d.judge))) out.push('The judge can’t be the payer or the person being paid.');
  return out;
}
export const restateExtras = d => Object.entries(CLAUSES).filter(([id]) => d[id]).map(([id, [, , say]]) => say(d[id])).join(' ');

/* ---- the simulator */
export function simulateProject(d) {
  const total = d.milestones.reduce((a, s) => a + BigInt(s.amount), 0n), n = d.milestones.length;
  const S = { now: 0, held: 0n, left: 0n, fundedAt: null, paid: {}, back: 0n, owed: {}, released: Array(n).fill(false), votes: d.milestones.map(() => []), heldPart: Array(n).fill(0n), heldUntil: Array(n).fill(0), refunded: false, frozenAt: null, froze: [], closed: false };
  const no = why => ({ ok: false, why }), yes = (x = {}) => ({ ok: true, ...x }), voters = d.votes ? d.votes.who : [d.approver], end = () => S.fundedAt + seconds(d.refundAfter);
  const owe = (to, x) => { if (x > 0n) { S.owed[to] = (S.owed[to] || 0n) + x; S.left -= x; } }, live = () => S.fundedAt === null ? 'not funded' : S.closed ? 'closed' : S.frozenAt !== null ? 'frozen' : '';
  const penalty = () => { if (!d.late) return 0; const t = S.now - S.fundedAt - seconds(d.late.after); return t <= 0 ? 0 : Math.min(Math.ceil(t / seconds(d.late.every)) * d.late.rate, d.late.max); };
  const M = { state: S, total, penalty, voters, wait: s => { S.now += s; },
    fund(w) { if (w !== d.payer) return no('only payer'); if (S.fundedAt !== null) return no('already funded'); S.fundedAt = S.now; S.left = S.held = total; return yes({ to: null, amount: total }); },
    approve(w, i) {
      const l = live(); if (l) return no(l); const v = voters.indexOf(w); if (v < 0) return no('only approver'); if (!d.milestones[i]) return no('no such step'); if (S.released[i]) return no('already released'); if (S.now >= end()) return no('too late');
      if (d.votes) { if (S.votes[i].includes(v)) return no('already voted'); S.votes[i].push(v); if (S.votes[i].length < d.votes.need) return yes({ vote: S.votes[i].length }); }
      S.released[i] = true; let x = BigInt(d.milestones[i].amount); const p = penalty(), cut = x * BigInt(p) / 10000n; owe(d.payer, cut); x -= cut; const keep = d.hold ? x * BigInt(d.hold.part) / 10000n : 0n;
      if (d.hold) { S.heldPart[i] = keep; S.heldUntil[i] = S.now + seconds(d.hold.for); } owe(d.payee, x - keep); return yes({ to: d.payee, amount: x - keep, cut, keep, penalty: p });
    },
    refund(w) { const l = live(); if (l) return no(l); if (w !== d.payer) return no('only payer'); if (S.now < end()) return no('too early'); if (S.refunded) return no('already refunded'); const x = d.milestones.reduce((a, s, i) => S.released[i] ? a : a + BigInt(s.amount), 0n); if (x === 0n) return no('nothing left'); S.refunded = true; owe(d.payer, x); return yes({ to: d.payer, amount: x, credit: true }); },
    withdraw(w) { const x = S.owed[w] || 0n; if (x === 0n) return no('nothing due'); S.owed[w] = 0n; S.held -= x; if (w === d.payer) S.back += x; else S.paid[w] = (S.paid[w] || 0n) + x; return yes({ to: w, amount: x }); } };
  if (d.hold) M.releaseHeld = i => { const l = live(); if (l) return no(l); if (!S.heldPart[i]) return no('nothing due'); if (S.now < S.heldUntil[i]) return no('too early'); const x = S.heldPart[i]; S.heldPart[i] = 0n; owe(d.payee, x); return yes({ to: d.payee, amount: x, credit: true }); };
  if (d.judge) {
    M.freeze = w => { const i = w === d.payer ? 0 : w === d.payee ? 1 : -1; const l = live(); if (l) return no(l); if (i < 0) return no('only the two sides'); if (S.froze.includes(i)) return no('one argument each'); if (S.left === 0n) return no('nothing left'); S.froze.push(i); S.frozenAt = S.now; return yes({ froze: true }); };
    M.rule = (w, x) => { if (w !== d.judge) return no('only the judge'); if (S.frozenAt === null || S.closed) return no('nothing to settle'); if (x > S.left) return no('more than is left'); const back = S.left - x; S.closed = true; S.heldPart.fill(0n); owe(d.payee, x); owe(d.payer, back); return yes({ to: d.payee, amount: x, rest: back, credit: true }); };
    M.unfreeze = () => { if (S.frozenAt === null || S.closed) return no('nothing to settle'); if (S.now < S.frozenAt + ANSWER) return no('too early'); S.frozenAt = null; return yes({ thawed: true }); };
  }
  return M;
}

/* ---- the contract */
export function projectBody(d, { $, clean, eth, total, token, send, fundHead }) {
  const n = d.milestones.length, v = d.votes, l = d.late, h = d.hold, j = d.judge, V = v?.who.length, on = (x, s) => x ? s : '', own = v || d.approver !== d.payer;
  return `contract Project {
    uint256 public constant TOTAL = ${total}; // ${$(total)}
    uint256 public constant REFUND_AFTER = ${seconds(d.refundAfter)}; // ${sayDuration(d.refundAfter)}, in seconds
${on(v, `    uint256 public constant VOTES_NEEDED = ${v?.need}; // out of ${V}
`)}${on(l, `    uint256 public constant LATE_AFTER = ${l && seconds(l.after)}; // ${l && sayDuration(l.after)}, in seconds
    uint256 public constant LATE_EVERY = ${l && seconds(l.every)}; // one ${l?.every.unit}, in seconds
    uint256 public constant LATE_RATE = ${l?.rate}; // ${l && pct(l.rate)}, in hundredths of a percent
    uint256 public constant LATE_MOST = ${l?.max}; // ${l && pct(l.max)}
`)}${on(h, `    uint256 public constant HOLD_PART = ${h?.part}; // ${h && pct(h.part)}, in hundredths of a percent
    uint256 public constant HOLD_TIME = ${h && seconds(h.for)}; // ${h && sayDuration(h.for)}, in seconds
`)}${on(j, `    uint256 public constant JUDGE_TIME = ${ANSWER}; // 30 days to answer, in seconds
`)}    address public immutable payer; // ${clean(d.payer)}
    address public immutable payee; // ${clean(d.payee)}
${v ? `    address[${V}] public voters; // ${v.who.map(clean).join(', ')}` : `    address public immutable approver; // ${clean(d.approver)}`}
${on(j, `    address public immutable judge; // ${clean(j || '')}
`)}${token.trimStart() ? token.replace(/^\n/, '') + '\n' : ''}
    uint256[${n}] public amounts = [uint256(${d.milestones[0].amount})${d.milestones.slice(1).map(s => ', ' + s.amount).join('')}];
    bool[${n}] public released;
${on(v, `    uint256[${n}] public votes;
    mapping(uint256 => mapping(uint256 => bool)) public voted; // step, voter
`)}${on(h, `    uint256[${n}] public heldPart;
    uint256[${n}] public heldUntil;
`)}    mapping(address => uint256) public owed; // ready to be taken out
    uint256 public left; // still waiting on the deal
    uint256 public fundedAt;
    bool public refunded;
${on(j, `    uint256 public frozenAt;
    bool[2] public froze; // each side can stop the deal once: 0 is the payer, 1 is the payee
    bool public closed;
`)}
    event Approved(uint256 indexed step, uint256 toPayee, uint256 backToPayer, uint256 heldBack);
    event Sent(address indexed to, uint256 amount);

    constructor(address payer_, address payee_${v ? `, address[${V}] memory voters_` : own ? ', address approver_' : ''}${on(j, ', address judge_')}${eth ? '' : ', address token_'}) {
        require(payer_ != address(0) && payee_ != address(0) && payer_ != payee_, "bad address");
        payer = payer_;
        payee = payee_;
${v ? `        for (uint256 i = 0; i < ${V}; i++) {
            require(voters_[i] != address(0) && voters_[i] != payee_, "bad voter");
            for (uint256 k = 0; k < i; k++) require(voters_[k] != voters_[i], "same voter twice");
        }
        voters = voters_;` : own ? `        require(approver_ != address(0), "bad address");
        approver = approver_;` : '        approver = payer_;'}
${on(j, `        require(judge_ != address(0) && judge_ != payer_ && judge_ != payee_, "bad judge");
        judge = judge_;
`)}${eth ? '' : `        require(token_.code.length > 0, "token is not a contract");
        token = token_;
`}    }

    modifier live() {
        require(fundedAt != 0, "not funded");
${on(j, `        require(!closed, "closed");
        require(frozenAt == 0, "frozen");
`)}        _;
    }

    // The condition for each step, in the words of the deal. The contract can't check these. People do.
    function condition(uint256 i) external pure returns (string memory) {
${d.milestones.map((s, i) => `        if (i == ${i}) return "${clean(s.when)}"; // ${$(s.amount)}`).join('\n')}
        revert("no such step");
    }

${fundHead.replace('fundedAt = block.timestamp;', 'fundedAt = block.timestamp;\n        left = TOTAL;')}

${on(l, `    // How much a payment loses if it's approved now, in hundredths of a percent. A ${l?.every.unit} that has started counts.
    function penalty() public view returns (uint256) {
        uint256 time = block.timestamp - fundedAt;
        if (time <= LATE_AFTER) return 0;
        uint256 loss = ((time - LATE_AFTER + LATE_EVERY - 1) / LATE_EVERY) * LATE_RATE;
        return loss < LATE_MOST ? loss : LATE_MOST;
    }

`)}    function approve(uint256 i) external live {
${v ? `        uint256 who = _voter(msg.sender);
` : `        require(msg.sender == approver, "only approver");
`}        require(i < ${n}, "no such step");
        require(!released[i], "already released");
        require(block.timestamp < fundedAt + REFUND_AFTER, "too late");
${on(v, `        require(!voted[i][who], "already voted");
        voted[i][who] = true;
        votes[i]++;
        if (votes[i] < VOTES_NEEDED) return;
`)}        released[i] = true;
        uint256 amount = amounts[i];
        uint256 cut = ${l ? '(amount * penalty()) / 10000' : '0'};
        uint256 held = ${h ? '((amount - cut) * HOLD_PART) / 10000' : '0'};
${on(h, `        heldPart[i] = held;
        heldUntil[i] = block.timestamp + HOLD_TIME;
`)}        emit Approved(i, amount - cut - held, cut, held);
${on(l, `        _owe(payer, cut);
`)}        _owe(payee, amount - cut - held);
    }
${on(v, `
    function _voter(address a) private view returns (uint256) {
        for (uint256 i = 0; i < ${V}; i++) if (voters[i] == a) return i;
        revert("only approver");
    }
`)}${on(h, `
    // Once the holdback time is up, anyone can release that part to the payee.
    function releaseHeld(uint256 i) external live {
        require(i < ${n} && heldPart[i] > 0, "nothing due");
        require(block.timestamp >= heldUntil[i], "too early");
        uint256 amount = heldPart[i];
        heldPart[i] = 0;
        _owe(payee, amount);
    }
`)}
    // After the refund date the payer can take back whatever was never approved.
    function refund() external live {
        require(msg.sender == payer, "only payer");
        require(block.timestamp >= fundedAt + REFUND_AFTER, "too early");
        require(!refunded, "already refunded");
        uint256 amount;
        for (uint256 i = 0; i < ${n}; i++) if (!released[i]) amount += amounts[i];
        require(amount > 0, "nothing left");
        refunded = true;
        _owe(payer, amount);
    }
${on(j, `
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
`)}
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
