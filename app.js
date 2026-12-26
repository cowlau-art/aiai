import { invented } from './src/guard.js';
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
const PROMPTS = ['a client is paying me 2k for a website, half when the design is approved and half when it’s live', 'ana, ben and cara are a band and want every sale split evenly', 'what is a smart contract?'];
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

// ---- the chat. The AI proposes a sentence, build() decides if it's a deal.
const said = []; let asked = '', busy = false;
const bubble = (cls, html) => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; $('talk').append(d); $('talk').scrollTop = 1e9; return d; };
const chips = list => `<div class="fx">${list.map(([t, k, v]) => `<button type="button" data-${k}="${esc(v)}">${esc(t)}</button>`).join('')}</div>`;
function present(deal, lead) { // show what the checker made of a sentence
  $('deal').value = deal; read(); const r = R, q = r.issues.find(i => i.level === 'question'), bad = r.issues.filter(i => i.level === 'error');
  const made = invented(deal, said.join(' ')), notes = [...(made.length ? [`I worked out ${made.map(n => n.toLocaleString('en-US')).join(' and ')} myself. Check it’s what you meant.`] : []), ...r.issues.filter(i => i.level === 'assumed').map(i => i.text)];
  asked = '';
  if (r.ok) bubble('ai ok', `${lead ? esc(lead) : 'Your smart contract is written.'}<q>${esc(r.readback)}</q>${notes.map(n => `<small>${esc(n)}</small>`).join('')}${chips([['Play it through', 'go', '.play'], ['See the code', 'go', '.code']])}`);
  else if (bad.length) bubble('ai er', `The checker won’t accept that yet: ${esc(bad[0].text)} Try saying it another way.`);
  else if (q) { asked = q.text; bubble('ai', `${lead ? esc(lead) + ' ' : ''}<b>${esc(q.text)}</b>${chips(q.fixes.map(f => [f.label, 'fix2', f.append]))}`); }
}
async function send(text) {
  text = text.trim(); if (!text || busy) return; busy = true; $('ask').querySelector('button').disabled = true;
  bubble('me', esc(text)); said.push(text); $('msg').value = ''; grow();
  const exact = build(text); // already an exact deal: no AI needed
  if (exact.deal && !exact.issues.some(i => i.level === 'error')) present(text);
  else {
    const wait = bubble('ai dots', '<i></i><i></i><i></i>'); let a;
    try { const r = await fetch('/api/aiai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: text, deal: chatting ? $('deal').value : '', asked }) }); a = await r.json(); if (!r.ok && !a.error) a = { error: 'Something went wrong.' }; } catch { a = { error: 'I can’t reach the AI right now.' }; }
    wait.remove();
    if (a.error) bubble('ai er', `${esc(a.error)} You can still write an exact deal, like “Pay Ana $500 when the design is approved. Refund me after 30 days.”`);
    else if (a.deal) { chatting = true; present(a.deal, a.reply); }
    else bubble('ai', esc(a.reply));
  }
  if (exact.deal) chatting = true;
  busy = false; $('ask').querySelector('button').disabled = false;
}
let chatting = false; const grow = () => { const m = $('msg'); m.style.height = 'auto'; m.style.height = m.scrollHeight + 4 + 'px'; };
$('msg').oninput = grow; $('msg').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($('msg').value); } };
$('ask').onsubmit = e => { e.preventDefault(); send($('msg').value); };
$('talk').onclick = e => { const b = e.target.closest('button'); if (!b) return; const D = b.dataset;
  if (D.say) send(D.say); else if (D.go) document.querySelector(D.go).scrollIntoView();
  else if (D.fix2) { bubble('me', esc(b.textContent)); said.push(b.textContent); present(applyFix($('deal').value, { append: D.fix2 })); } };
bubble('ai', `Hi, I’m aiAI. Tell me who’s paying whom, how much, and what has to happen first. I’ll write the smart contract.${chips(PROMPTS.map(p => [p, 'say', p]))}`);

// ---- what you keep
const FEES = { fiverr: ['Fiverr', j => j * .2], upwork: ['Upwork', j => j * .15], escrow: ['Escrow.com', j => Math.max(50, j * .026)] };
const whole = n => '$' + Math.round(n).toLocaleString('en-US');
function calc() {
  const job = Number($('c1').value), n = Number($('c2').value), [name, fee] = FEES[document.querySelector('[name=f]:checked').value], year = fee(job) * n * 12, made = job * n * 12;
  $('o1').textContent = whole(job); $('o2').textContent = n; $('keep').textContent = whole(year);
  $('cmp').innerHTML = `<div>${name} takes ${whole(year)} of your ${whole(made)}<span style="--w:${year / made * 100}%"></span></div><div>aiAI takes $0<span style="--w:0%"></span></div>`;
}
['c1', 'c2'].forEach(i => $(i).oninput = calc); document.querySelectorAll('[name=f]').forEach(r => r.onchange = calc); calc();

// ---- who it's for
const USES = [
  ['Freelancers and contractors', 'The client’s money is in before you start, and each approved step pays you the same minute. You can say yes to people you’ve never met.', 0, '#ffe552'],
  ['Bands and creators', 'Every sale splits itself the moment it lands. You spend the time making the next thing instead of doing the sums.', 2, '#bdebd6'],
  ['Coaches and consultants', 'The whole retainer is locked in up front, and you collect your share every month. No invoices and no gaps between them.', 4, '#a9dcff'],
  ['People who sell things', 'The buyer’s money is locked before you hand over the keys, so you can take the best offer and not only the safest one.', 1, '#ffc08f'],
  ['Co-founders', 'Shares are earned by staying. If someone leaves in month eight, what they didn’t earn comes back to the company.', 3, '#d9c8ff'],
  ['The one who’s paying', 'If the work never shows up, you take your money back on the date you set. That’s easier to agree to than a deposit.', 0, '#e8eef6'],
];
$('uses').innerHTML = USES.map(([t, d, e, b]) => `<article style="--b:${b}"><h3>${t}</h3><p>${d}</p><button data-use="${e}">Try this deal</button></article>`).join('');
$('uses').onclick = e => { const b = e.target.closest('[data-use]'); if (b) { $('deal').value = EXAMPLES[b.dataset.use][1]; read(); $('write').scrollIntoView(); } };

// ---- install as an app, where the browser offers it
let ask; addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; $('install').hidden = false; });
$('install').onclick = () => { ask?.prompt(); $('install').hidden = true; };
