import { applyFix, build, sayDuration, sayMoney, seconds, simulate } from './src/index.js';

const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const EXAMPLES = [
  ['A freelance job', 'Pay Ana $500 when the wireframes are approved, then $1,500 when the site is live. Refund whatever is left after 90 days.'],
  ['Selling a car', 'The buyer pays the seller 2 ETH when the title is transferred. The agent approves. Refund the buyer after 45 days.'],
  ['Splitting sales', 'Split every sale 60% to Ana, 30% to Ben and 10% to Cy.'],
  ['Startup shares', 'Vest 10,000 USDC to Ana over 4 years with a 1 year cliff. I can cancel anytime.'],
  ['A monthly retainer', 'Pay Ana $2,000 every month for 6 months. I can cancel anytime.'],
  ['Something missing', 'Pay Ana $500 when the design is approved.'],
];
const WHY = { 'only payer': 'only the payer can do that', 'only payee': 'only the person being paid can do that', 'only approver': 'only the approver can do that', 'not funded': 'nobody has put the money in yet', 'already funded': 'the money is already in', 'already released': 'that step is already paid', 'too late': 'the refund date has passed', 'too early': 'it isn’t the refund date yet', 'already refunded': 'the refund already went out', 'nothing left': 'there’s nothing left to return', 'nothing due': 'nothing is due yet', 'already cancelled': 'it’s already cancelled' };
const up = s => s[0].toUpperCase() + s.slice(1), low = s => s === 'You' ? 'you' : s;
let R, sim, log = [];

function read() {
  const text = $('deal').value; R = build(text);
  let h = '', at = 0;
  for (const s of R.spans) { if (s.start < at) continue; h += esc(text.slice(at, s.start)) + `<span class="${s.type}">${esc(text.slice(s.start, s.end))}</span>`; at = s.end; }
  $('ink').innerHTML = h + esc(text.slice(at)) + '\u200b';
  $('notes').innerHTML = (R.ok ? `<p class="rb"><small>What I understood</small>${esc(R.readback)}</p>` : '') +
    [...R.issues].sort((a, b) => 'eqa'.indexOf(a.level[0]) - 'eqa'.indexOf(b.level[0])).filter(i => R.ok || i.level !== 'assumed')
      .map(i => `<div class="n ${i.level}">${esc(i.text)}${i.fixes ? `<div class="fx">${i.fixes.map(f => `<button data-fix="${esc(f.append)}">${esc(f.label)}</button>`).join('')}</div>` : ''}</div>`).join('');
  $('out').classList.toggle('off', !R.ok); $('out').inert = !R.ok;
  if (R.ok) { reset(); code(); }
}
function code() {
  $('sol').innerHTML = esc(R.code).replace(/(\/\/[^\n]*)|(&quot;.*?&quot;)|\b(contract|interface|function|constructor|event|receive|external|public|private|view|pure|payable|constant|immutable|indexed|returns|return|require|emit|if|for|revert|memory)\b|\b(address|uint256|bool|string|bytes)\b/g, (m, c, q, w, t) => `<span class="${c ? 'c' : q ? 'q' : w ? 'w' : 't'}">${m}</span>`);
  $('remix').href = 'https://remix.ethereum.org/#code=' + btoa(unescape(encodeURIComponent(R.code))).replace(/=+$/, '') + '&lang=en';
}

const money = a => sayMoney(a, R.deal.asset);
const when = t => { if (!t) return 'Start'; const d = Math.floor(t / 86400); return d ? `Day ${d.toLocaleString('en-US')}` : `Hour ${Math.floor(t / 3600)}`; };
function reset() { sim = simulate(R.deal); log = []; draw(); }
function note(text, no) { log.unshift({ t: sim.state.now, text, no }); log.length = Math.min(log.length, 9); }

function acts() { // who can press what
  const d = R.deal, a = {}, add = (who, label, go) => (a[who] ??= []).push({ label, go });
  if (d.kind === 'split') { d.shares.forEach((s, i) => add(s.to, 'Take my share', () => sim.release(i))); return a; }
  add(d.payer, `Put in ${money(sim.total)}`, () => sim.fund(d.payer));
  if (d.kind === 'escrow') {
    d.milestones.forEach((m, i) => add(d.approver, `Approve: ${m.when}`, () => sim.approve(d.approver, i)));
    add(d.payer, 'Take the refund', () => sim.refund(d.payer));
  } else { add(d.payee, 'Take what’s due', () => sim.claim(d.payee)); if (d.cancel) add(d.payer, 'Cancel the rest', () => sim.cancel(d.payer)); }
  add('A stranger', d.kind === 'escrow' ? 'Try to approve a payment' : 'Try to take the money', () => d.kind === 'escrow' ? sim.approve('A stranger', 0) : sim.claim('A stranger'));
  return a;
}
let A = {};
function draw() {
  const d = R.deal, s = sim.state; A = acts();
  const top = d.kind === 'split' ? (s.received || 1n) : sim.total, pct = x => Number(x * 1000n / top) / 10 + '%';
  const names = d.kind === 'split' ? d.shares.map(x => x.to) : [...new Set([d.payer, d.approver, d.payee].filter(Boolean)), 'A stranger'];
  const card = (n, amount, label, i) => `<div class="p ${n === 'A stranger' ? 's' : ''}"><header><b>${esc(up(n))}</b>${amount === null ? '' : `<i>${label}${money(amount)}</i>`}</header>${amount === null ? '' : `<div class="bar"><span style="--w:${pct(amount)}"></span></div>`}${A[n] ? `<div class="a">${A[n].map((b, j) => `<button data-a="${i}:${j}">${esc(b.label)}</button>`).join('')}</div>` : ''}</div>`;
  const vault = `<div class="p k"><header><b>The contract</b><i>${money(s.held)}</i></header><div class="bar"><span style="--w:${pct(s.held)}"></span></div>${d.kind === 'split' ? `<div class="a"><button data-in="${d.asset === 'eth' ? '1000000000000000000' : '1000000000'}">A customer pays ${d.asset === 'eth' ? '1 ETH' : '$1,000'}</button></div>` : `<p>${s.fundedAt === null ? 'Empty. Nothing starts until the money is in.' : d.kind === 'escrow' ? 'Holds the money until each step is approved.' : `Earned so far: ${money(sim.earned())}`}</p>`}</div>`;
  const cards = names.map((n, i) => card(n, n === 'A stranger' ? null : n === d.payer ? (s.fundedAt === null ? sim.total : s.back) : (s.paid[n] || (n === d.payee || d.kind === 'split' ? 0n : null)), '', i));
  $('who').innerHTML = d.kind === 'split' ? vault + cards.join('') : cards[0] + vault + cards.slice(1).join('');
  $('who').dataset.names = JSON.stringify(names);
  const jumps = d.kind === 'split' ? [] : d.kind === 'escrow' ? [['1 day', 86400], [sayDuration(d.refundAfter), seconds(d.refundAfter)]] : d.kind === 'installments' ? [['1 day', 86400], [sayDuration(d.every), seconds(d.every)]] : [['30 days', 2592000], ['1 year', 31536000]];
  $('clock').innerHTML = `<b>${when(s.now)}</b>` + (jumps.length ? `<p>${s.fundedAt === null ? 'The clock on the deal starts when the money goes in.' : d.kind === 'escrow' ? `Refund date: day ${Math.round((s.fundedAt + seconds(d.refundAfter)) / 86400).toLocaleString('en-US')}` : 'Skip ahead to see what comes due.'}</p>` : '<p>A split has no clock. Money can come in and go out at any time.</p>') + `<div class="a">${jumps.map(([l, n]) => `<button data-t="${n}">Skip ${l}</button>`).join('')}<button data-r>Start over</button></div>`;
  $('log').innerHTML = log.map(l => `<li class="${l.no ? 'no' : ''}"><span>${when(l.t)}</span><span>${esc(l.text)}</span></li>`).join('');
}

$('ex').innerHTML = EXAMPLES.map(([n], i) => `<button data-e="${i}">${n}</button>`).join('');
$('ex').onclick = e => { const b = e.target.closest('[data-e]'); if (b) { $('deal').value = EXAMPLES[b.dataset.e][1]; read(); } };
$('deal').oninput = read;
$('notes').onclick = e => { const b = e.target.closest('[data-fix]'); if (b) { $('deal').value = applyFix($('deal').value, { append: b.dataset.fix }); read(); $('deal').focus(); } };
$('out').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const D = b.dataset;
  if ('r' in D) return reset();
  if (D.t) { sim.wait(Number(D.t)); note(b.textContent.replace('Skip', 'Skipped')); }
  else if (D.in) { sim.deposit(BigInt(D.in)); note(`A customer paid ${money(D.in)}.`); }
  else if (D.a) {
    const [i, j] = D.a.split(':'), n = JSON.parse($('who').dataset.names)[i], r = A[n][j].go();
    if (!r.ok) note(`Refused: ${WHY[r.why] || r.why}.`, true);
    else note(r.to ? `${money(r.amount)} went to ${low(r.to)}.` : `${up(n)} put in ${money(r.amount)}.`);
  } else return;
  const key = D.a ? `[data-a="${D.a}"]` : D.t ? `[data-t="${D.t}"]` : '[data-in]';
  draw(); document.querySelector(key)?.focus({ preventScroll: true });
};
$('copy').onclick = async e => { try { await navigator.clipboard.writeText(R.code); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select the text to copy'; } setTimeout(() => e.target.textContent = 'Copy', 1600); };
$('save').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([R.code])); a.download = /^contract (\w+)/m.exec(R.code)[1] + '.sol'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
$('deal').value = EXAMPLES[0][1]; read();
