import { setupSwitch } from './chatbots/switch.js';
import { SCORES } from './chatbots/scores.js';
import { invented, strangers, swapped } from './src/guard.js';
import { applyFix, build, restate, sayDuration, sayMoney, seconds, simulate } from './src/index.js';
import { setup, unwrap } from './src/handoff.js';
import { KINDS } from './src/kinds.js';
import { NODES, fact, livePrice, price } from './src/oracle.js';
import { SYSTEM } from './src/prompt.js';
import { SCENARIOS, SIMPLE } from './src/scenarios.js';
import { about, cents2 } from './src/shared.js';
import { sheet, wire } from './src/terms.js';
import { trace } from './src/trace.js';

const $ = id => document.getElementById(id),
  esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const EXAMPLES = SIMPLE;
const EXTRAS = {
  votes: [
    'A vote',
    d => ({
      need: 2,
      who: ['Cara', 'Dev', 'Elena']
        .filter(x => x !== d.payee && x !== d.payer)
        .concat('the inspector')
        .slice(0, 3),
    }),
  ],
  late: [
    'A late penalty',
    d => {
      const n = Math.max(1, Math.floor(seconds(d.refundAfter) / 172800));
      return { rate: 200, every: { n: 1, unit: n > 14 ? 'week' : 'day' }, after: { n, unit: 'day' }, max: 2000 };
    },
  ],
  hold: ['A holdback', () => ({ part: 1000, for: { n: 30, unit: 'day' } })],
  weather: ['The weather, from Chainlink', () => ({ max: 30 })],
  cost: ['Steel prices, from Chainlink', () => ({ thing: 'steel', over: 1000, max: 500 })],
  judge: ['A judge', d => ['Kim', 'the judge'].find(x => x !== d.payer && x !== d.payee)],
};
const PROMPTS = [
  'pay me $500 if my flight is more than 2 hours late, i’ll pay 25 for it',
  'a client is paying me 2k for a website, half when the design is approved and half when it’s live',
  'ana lends me $1,000 and i leave 1 eth. i pay back 1,100 in 30 days',
  'what is a smart contract?',
];
const WHY = {
  'only payer': 'only the payer can do that',
  'only payee': 'only the person being paid can do that',
  'only approver': 'only the approver can do that',
  'not funded': 'nobody has put the money in yet',
  'already funded': 'the money is already in',
  'already released': 'that step is already paid',
  'too late': 'the refund date has passed',
  'too early': 'it isn’t the refund date yet',
  'already refunded': 'the refund already went out',
  'nothing left': 'there’s nothing left to return',
  'nothing due': 'nothing is due yet',
  'already cancelled': 'it’s already cancelled',
  'already voted': 'they already voted on that step',
  frozen: 'there’s an argument, so everything has stopped',
  closed: 'the judge already ended the deal',
  'only the two sides': 'only the two sides can do that',
  'one argument each': 'each side can only stop the deal once',
  'only the judge': 'only the judge can do that',
  'nothing to settle': 'nobody is arguing',
  'old price': 'Chainlink’s price is more than three hours old, and the contract won’t guess',
  'no price': 'Chainlink has no price',
  'only Chainlink': 'that didn’t come from Chainlink',
  'the loan is healthy': 'the loan isn’t late and the ETH is still worth enough',
  'price moved': 'the price moved past what they asked for',
  'over the daily limit': 'that’s over the daily limit',
  'closed ': '',
};
const up = s => s[0].toUpperCase() + s.slice(1),
  low = s => (s === 'You' ? 'you' : s);
let R,
  sim,
  log = [],
  ran = null;

function read() {
  const text = $('deal').value;
  mark([...document.querySelectorAll('#shelf [data-s]')].find(b => SCENARIOS[b.dataset.s].text === text));
  R = build(text);
  let h = '',
    at = 0;
  for (const s of R.spans) {
    if (s.start < at) continue;
    h += esc(text.slice(at, s.start)) + `<span class="${s.type}">${esc(text.slice(s.start, s.end))}</span>`;
    at = s.end;
  }
  $('ink').innerHTML = h + esc(text.slice(at)) + '\u200b';
  $('notes').innerHTML =
    (R.ok ? `<p class="rb"><small>What I understood</small>${esc(R.readback)}</p>` : '') +
    [...R.issues]
      .sort((a, b) => 'eqa'.indexOf(a.level[0]) - 'eqa'.indexOf(b.level[0]))
      .filter(i => R.ok || i.level !== 'assumed')
      .map(
        i =>
          `<div class="n ${i.level}">${esc(i.text)}${i.fixes ? `<div class="fx">${i.fixes.map(f => `<button data-fix="${esc(f.append)}">${esc(f.label)}</button>`).join('')}</div>` : ''}</div>`,
      )
      .join('');
  $('out').classList.toggle('off', !R.ok);
  $('out').inert = !R.ok;
  extra();
  if (R.ok) {
    reset();
    code();
    drawSheet();
  }
}
// Buttons that add or drop one clause at a time, for a payment that waits for approval.
function extra() {
  const d = R.deal,
    on = R.ok && (d.kind === 'escrow' || d.kind === 'project');
  $('more').hidden = !on;
  if (!on) return;
  const all = Object.keys(EXTRAS).every(k => d[k]),
    count = (R.code.match(/require\(|\bif \(/g) || []).length;
  $('more').innerHTML =
    `<h3 class="ex3">Now bring in the lawyers</h3><p>Real contracts pile up conditions. Add one and watch the contract grow.</p><div class="ex">${Object.entries(
      EXTRAS,
    )
      .map(([k, [n]]) => `<button data-x="${k}" aria-pressed="${!!d[k]}">${d[k] ? '✓' : '+'} ${n}</button>`)
      .join(
        '',
      )}<button data-x="all">${all ? 'Back to simple' : 'Add everything'}</button></div><p class="cnt" aria-live="polite"><b>${R.code.split('\n').length}</b> lines of code, <b>${count}</b> conditions</p>`;
}
// Jumps from a line on the term sheet to the function behind it.
function showCode(fn) {
  const all = R.code.split('\n'),
    from = all.findIndex(l => l.startsWith(`    function ${fn}(`) && l.endsWith('{')),
    to = all.indexOf('    }', from),
    ln = $('sol').children;
  for (const e of ln) e.classList.remove('hit');
  if (from < 0) return;
  let top = from;
  while (/^ {4}\/\//.test(all[top - 1])) top--;
  for (let i = top; i <= to; i++) ln[i].classList.add('hit');
  document.querySelector('.code').scrollIntoView();
  const pre = $('sol').parentElement;
  pre.scrollTop = ln[top].offsetTop - ln[0].offsetTop - 20;
  pre.focus({ preventScroll: true });
}
const drawSheet = wire($('sheet'), { get: () => sheet(R.deal), show: showCode });
function code() {
  const painted = esc(R.code).replace(
    /(\/\/[^\n]*)|(&quot;.*?&quot;)|\b(contract|interface|function|constructor|event|receive|external|public|private|view|pure|payable|constant|immutable|indexed|returns|return|require|emit|if|for|revert|memory)\b|\b(address|uint256|bool|string|bytes)\b/g,
    (m, c, q, w, t) => `<span class="${c ? 'c' : q ? 'q' : w ? 'w' : 't'}">${m}</span>`,
  );
  $('sol').innerHTML = painted
    .split('\n')
    .map(l => `<span class="ln">${l || ' '}</span>`)
    .join('');
  $('remix').href =
    'https://remix.ethereum.org/#code=' + btoa(unescape(encodeURIComponent(R.code))).replace(/=+$/, '') + '&lang=en';
}

const money = a => sayMoney(a, R.deal.asset);
const when = t => {
  if (!t) return 'Start';
  const d = Math.floor(t / 86400);
  return d ? `Day ${d.toLocaleString('en-US')}` : `Hour ${Math.floor(t / 3600)}`;
};
let oracle = { liars: 0, wrongSource: false, quiet: false, eth: 1500, last: null };
const isKind = () => !!KINDS[R.deal.kind],
  priceMode = () => KINDS[R.deal.kind]?.oracle === 'price';
function tick() {
  if (priceMode() && !oracle.quiet) {
    oracle.last = price(oracle.eth, oracle);
    sim.feed(BigInt(Math.round(oracle.last.value * 1e8)));
  }
}
function reset() {
  sim = simulate(R.deal);
  log = [];
  ran = null;
  Object.assign(oracle, { liars: 0, wrongSource: false, quiet: false, last: null });
  tick();
  draw();
}
const now = () => (sim.state || sim.S).now;
function note(text, no) {
  log.unshift({ t: now(), text, no });
  log.length = Math.min(log.length, 9);
}

function acts() {
  // who can press what
  const d = R.deal,
    a = {},
    add = (who, label, go, fn) => (a[who] ??= []).push({ label, go, fn });
  if (d.kind === 'split') {
    d.shares.forEach((s, i) => add(s.to, 'Take my share', () => sim.release(i), 'release'));
    return a;
  }
  add(d.payer, `Put in ${money(sim.total)}`, () => sim.fund(d.payer), 'fund');
  if (d.kind === 'project') {
    const left = sim.state.left,
      both = [d.payer, d.payee];
    sim.voters.forEach(v =>
      d.milestones.forEach(
        (m, i) =>
          sim.state.released[i] ||
          add(v, `${d.votes ? 'Vote yes' : 'Approve'}: ${m.when}`, () => sim.approve(v, i), 'approve'),
      ),
    );
    if (d.hold)
      d.milestones.forEach(
        (m, i) =>
          sim.state.heldPart[i] &&
          add(d.payee, `Collect the holdback: ${m.when}`, () => sim.releaseHeld(i), 'releaseHeld'),
      );
    both.forEach(w => add(w, 'Take my money out', () => sim.withdraw(w), 'withdraw'));
    add(d.payer, 'Take the refund', () => sim.refund(d.payer), 'refund');
    if (d.judge) {
      both.forEach(w => add(w, 'Start an argument', () => sim.freeze(w), 'freeze'));
      [
        [`Give ${low(d.payee)} what’s left`, left],
        ['Split what’s left', left / 2n],
        [`Give ${low(d.payer)} what’s left`, 0n],
      ].forEach(([l, x]) => add(d.judge, l, () => sim.rule(d.judge, x), 'rule'));
      add('A stranger', 'Restart it if the judge never answers', () => sim.unfreeze(), 'unfreeze');
    }
    add('A stranger', 'Try to approve a payment', () => sim.approve('A stranger', 0), 'approve');
    return a;
  }
  if (d.kind === 'escrow') {
    d.milestones.forEach((m, i) => add(d.approver, `Approve: ${m.when}`, () => sim.approve(d.approver, i), 'approve'));
    add(d.payer, 'Take the refund', () => sim.refund(d.payer), 'refund');
  } else {
    add(d.payee, 'Take what’s due', () => sim.claim(d.payee), 'claim');
    if (d.cancel) add(d.payer, 'Cancel the rest', () => sim.cancel(d.payer), 'cancel');
  }
  add(
    'A stranger',
    d.kind === 'escrow' ? 'Try to approve a payment' : 'Try to take the money',
    () => (d.kind === 'escrow' ? sim.approve('A stranger', 0) : sim.claim('A stranger')),
    d.kind === 'escrow' ? 'approve' : 'claim',
  );
  return a;
}
let A = {};
// The nine bigger kinds describe their own people, buttons and state, so one drawing works for all of them.
function drawKind() {
  const S = sim.S,
    moves = sim.moves();
  A = {};
  for (const m of moves) (A[m.who] ??= []).push({ label: m.label, fn: m.fn, go: () => sim.go(m) });
  const names = [...new Set([...sim.people, ...Object.keys(A)])],
    net = n =>
      [
        S.net[n] && `${S.net[n] > 0n ? '+' : '−'}${cents2(S.net[n] < 0n ? -S.net[n] : S.net[n])}`,
        S.netEth[n] && `${S.netEth[n] > 0n ? '+' : '−'}${about(S.netEth[n] < 0n ? -S.netEth[n] : S.netEth[n])}`,
      ]
        .filter(Boolean)
        .join(', ');
  const vault = `<div class="p k"><header><b>The contract</b><i>${sim.holds && S.coins ? '' : [S.usd || !S.eth ? cents2(S.usd) : '', S.eth ? about(S.eth) : ''].filter(Boolean).join(' + ')}</i></header><p>${sim.lines().map(esc).join('<br>')}</p></div>`;
  const cards = names.map((n, i) => {
    const due = [S.owed[n] && cents2(S.owed[n]), S.owedEth[n] && about(S.owedEth[n])].filter(Boolean).join(' and '),
      has = sim.holds?.(n);
    return `<div class="p ${n === 'A stranger' ? 's' : ''}"><header><b>${esc(up(n))}</b><i>${esc(net(n))}</i></header>${has && n !== 'A stranger' ? `<p>${esc(has)}</p>` : ''}${due ? `<p>${due} is ready to take out.</p>` : ''}${A[n] ? `<div class="a">${A[n].map((b, j) => `<button data-a="${i}:${j}">${esc(b.label)}</button>`).join('')}</div>` : ''}</div>`;
  });
  $('who').innerHTML = cards[0] + vault + cards.slice(1).join('');
  $('who').dataset.names = JSON.stringify(names);
  clock(sim.jumps, sim.jumps.length ? 'Skip ahead to see what changes.' : 'This one has no deadlines.');
}
function clock(jumps, text) {
  $('clock').innerHTML =
    `<b>${when(now())}</b><p>${text}</p><div class="a">${jumps.map(([l, n]) => `<button data-t="${n}">Skip ${l}</button>`).join('')}<button data-r>Start over</button></div>${ran && ran.label ? '<p><a href="#trace">See what the contract just checked ↓</a></p>' : ''}`;
}
function finish(d) {
  $('log').innerHTML = log
    .map(l => `<li class="${l.no ? 'no' : ''}"><span>${when(l.t)}</span><span>${esc(l.text)}</span></li>`)
    .join('');
  $('flow').innerHTML = flow(d);
  drawOracle();
  show();
}

// ---- Chainlink, for the deals that need something from outside
function drawOracle() {
  const pm = priceMode(),
    facts = sim.facts,
    box = $('oracle');
  box.hidden = !(pm || facts);
  if (box.hidden) return;
  sim.refresh?.();
  const o = oracle.last,
    L = oracle.liars;
  const cell = i => {
    const v = o?.says[i];
    return `<i class="${o ? (o.lied[i] ? 'lie' : v !== o.value && !pm ? 'no' : '') : 'no'}">${o ? (pm ? Math.round(v).toLocaleString('en-US') : v === o.value ? '✓' : '✕') : ''}</i>`;
  };
  const told = !o
    ? pm
      ? 'No price yet.'
      : 'The contract can’t look anything up. Tell the nodes what happened, and see if it gets through.'
    : pm
      ? oracle.quiet
        ? 'The network has gone quiet. The contract refuses a price older than three hours.'
        : `The middle answer wins: <b>$${o.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>${L > 3 ? ' Most of the nodes are lying, so the price is wrong and the contract believes it.' : L ? ` ${L === 1 ? 'One liar doesn’t' : L + ' liars don’t'} change it.` : ''}`
      : o.text;
  box.innerHTML = `<div class="or1"><h3>Chainlink</h3><p>${pm ? 'Seven nodes each give the price of ETH.' : `Seven nodes each look it up. Five have to match.`}</p><div class="nodes">${Array.from({ length: NODES }, (_, i) => cell(i)).join('')}</div><p class="told" aria-live="polite">${told}</p></div>
  <div class="or2">${pm ? `<label>Price of ETH <output>$${oracle.eth.toLocaleString('en-US')}</output><input id="ethp" type="range" min="200" max="8000" step="50" value="${oracle.eth}"></label><div class="a"><button data-live>Use the real price now</button></div>` : `<p><b>What happened out there?</b></p><div class="a">${facts.map((f, i) => `<button data-f="${i}">${esc(f.label)}</button>`).join('')}</div>`}
  <label>Nodes that lie <output>${L}</output><input id="liars" type="range" min="0" max="7" value="${L}"></label><label class="ck"><input id="odd" type="checkbox" ${(pm ? oracle.quiet : oracle.wrongSource) ? 'checked' : ''}> ${pm ? 'The network stops answering' : 'The website they all read is wrong'}</label></div>`;
}
$('oracle').oninput = e => {
  const t = e.target;
  if (t.id === 'ethp') {
    oracle.eth = Number(t.value);
    t.previousElementSibling.textContent = '$' + oracle.eth.toLocaleString('en-US');
  } else if (t.id === 'liars') {
    oracle.liars = Number(t.value);
    t.previousElementSibling.textContent = t.value;
  }
};
$('oracle').onchange = e => {
  const t = e.target,
    id = t.id;
  if (id === 'odd') oracle[priceMode() ? 'quiet' : 'wrongSource'] = t.checked;
  if (!priceMode()) oracle.last = null;
  ran = null;
  tick();
  draw();
  $(id)?.focus({ preventScroll: true });
};
$('oracle').onclick = async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if ('live' in b.dataset) {
    b.disabled = true;
    b.textContent = 'Asking Chainlink…';
    try {
      const x = await livePrice();
      oracle.eth = Math.round(x.price * 100) / 100;
      oracle.quiet = false;
      tick();
      note(
        `Chainlink’s real feed on the Sepolia test network says $${x.price.toLocaleString('en-US', { maximumFractionDigits: 2 })}. It was updated ${new Date(x.at * 1000).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`,
      );
    } catch {
      note('Couldn’t reach the test network. Try again in a moment.', true);
    }
    ran = null;
    return draw();
  }
  const i = Number(b.dataset.f),
    f = sim.facts[i],
    v = f.args[1],
    same = f.quiet ? 'arrived' : v,
    other = f.quiet ? 'not there' : f.lie,
    o = fact(same, other, oracle),
    say = x => (f.quiet ? x : sim.tell([f.args[0], x]));
  oracle.last = o;
  if (o.value === null) {
    o.text = `The nodes don’t agree, so nothing is sent. The contract keeps waiting.`;
    ran = null;
    note('Chainlink’s nodes didn’t agree. Nothing was sent.', true);
  } else if (f.quiet && o.value !== 'arrived') {
    o.text = 'The nodes agree it hasn’t arrived, so there’s nothing to send.';
    ran = null;
    note('Chainlink says it hasn’t arrived.', true);
  } else {
    const r = sim.onReport
        ? sim.onReport('Chainlink', f.args[0], f.quiet ? v : o.value)
        : sim.go({ who: 'Chainlink', fn: 'onReport', args: [f.args[0], f.quiet ? v : o.value] }),
      wrong = o.value !== same;
    o.text = `${o.says.filter(x => x === o.value).length} of 7 say <b>${esc(say(o.value))}</b>, so it goes to the contract.${wrong ? (oracle.wrongSource ? ' <strong>It’s wrong.</strong> Every honest node read the same bad website, and nothing here can catch that. That’s why big deals add a judge.' : ' <strong>It’s a lie.</strong> With this many bad nodes, the contract can’t tell.') : ''}`;
    ran = { fn: 'onReport', r, who: 'Chainlink', label: say(o.value) };
    note(r.ok ? r.say : `Refused: ${WHY[r.why] || r.why}.`, !r.ok);
  }
  draw();
  document.querySelector(`[data-f="${i}"]`)?.focus({ preventScroll: true });
};
function draw() {
  if (isKind()) {
    drawKind();
    return finish(R.deal);
  }
  const d = R.deal,
    s = sim.state;
  A = acts();
  const top = d.kind === 'split' ? s.received || 1n : sim.total,
    pct = x => Number((x * 1000n) / top) / 10 + '%';
  const names =
      d.kind === 'split'
        ? d.shares.map(x => x.to)
        : [
            ...new Set(
              [d.payer, d.payee, ...(d.kind === 'project' ? [...sim.voters, d.judge] : [d.approver])].filter(Boolean),
            ),
            'A stranger',
          ],
    P = d.kind === 'project';
  const card = (n, amount, label, i) =>
    `<div class="p ${n === 'A stranger' ? 's' : ''}"><header><b>${esc(up(n))}</b>${amount === null ? '' : `<i>${label}${money(amount)}</i>`}</header>${amount === null ? '' : `<div class="bar"><span style="--w:${pct(amount)}"></span></div>`}${P && s.owed[n] ? `<p>${money(s.owed[n])} is ready to take out.</p>` : ''}${A[n] ? `<div class="a">${A[n].map((b, j) => `<button data-a="${i}:${j}">${esc(b.label)}</button>`).join('')}</div>` : ''}</div>`;
  const vault = `<div class="p k"><header><b>The contract</b><i>${money(s.held)}</i></header><div class="bar"><span style="--w:${pct(s.held)}"></span></div>${d.kind === 'split' ? `<div class="a"><button data-in="${d.asset === 'eth' ? '1000000000000000000' : '1000000000'}">A customer pays ${d.asset === 'eth' ? '1 ETH' : '$1,000'}</button></div>` : `<p>${s.fundedAt === null ? 'Empty. Nothing starts until the money is in.' : P ? state(d, s) : d.kind === 'escrow' ? 'Holds the money until each step is approved.' : `Earned so far: ${money(sim.earned())}`}</p>`}</div>`;
  const cards = names.map((n, i) =>
    card(
      n,
      n === 'A stranger'
        ? null
        : n === d.payer
          ? s.fundedAt === null
            ? sim.total
            : s.back
          : (s.paid[n] ?? (n === d.payee || d.kind === 'split' ? 0n : null)),
      '',
      i,
    ),
  );
  $('who').innerHTML = d.kind === 'split' ? vault + cards.join('') : cards[0] + vault + cards.slice(1).join('');
  $('who').dataset.names = JSON.stringify(names);
  const jumps =
    d.kind === 'split'
      ? []
      : P
        ? [
            ...new Map(
              [{ n: 1, unit: 'day' }, d.late?.every, d.hold?.for, d.late?.after, d.refundAfter]
                .filter(Boolean)
                .sort((a, b) => seconds(a) - seconds(b))
                .map(x => [seconds(x), [sayDuration(x), seconds(x)]]),
            ).values(),
          ]
        : d.kind === 'escrow'
          ? [
              ['1 day', 86400],
              [sayDuration(d.refundAfter), seconds(d.refundAfter)],
            ]
          : d.kind === 'installments'
            ? [
                ['1 day', 86400],
                [sayDuration(d.every), seconds(d.every)],
              ]
            : [
                ['30 days', 2592000],
                ['1 year', 31536000],
              ];
  $('clock').innerHTML =
    `<b>${when(s.now)}</b>` +
    (jumps.length
      ? `<p>${s.fundedAt === null ? 'The clock on the deal starts when the money goes in.' : P || d.kind === 'escrow' ? `Refund date: day ${Math.round((P ? sim.end() : s.fundedAt + seconds(d.refundAfter)) / 86400).toLocaleString('en-US')}` : 'Skip ahead to see what comes due.'}</p>`
      : '<p>A split has no clock. Money can come in and go out at any time.</p>') +
    `<div class="a">${jumps.map(([l, n]) => `<button data-t="${n}">Skip ${l}</button>`).join('')}<button data-r>Start over</button></div>${ran && ran.label ? '<p><a href="#trace">See what the contract just checked ↓</a></p>' : ''}`;
  finish(d);
}
function state(d, s) {
  // one line per step of a project
  if (s.closed) return 'The judge ended the deal.';
  return (
    (s.frozenAt !== null ? `<b>Stopped.</b> ${esc(up(d.judge))} has 30 days to decide.<br>` : '') +
    d.milestones
      .map(
        (m, i) =>
          `${esc(up(m.when))}: ${s.released[i] ? (s.heldPart[i] ? `paid, with ${money(s.heldPart[i])} held until day ${Math.ceil(s.heldUntil[i] / 86400)}` : 'paid') : d.votes ? `${s.votes[i].length} of ${d.votes.need} votes` : 'waiting'}`,
      )
      .join('<br>') +
    (d.late && sim.penalty() ? `<br>Late penalty now: ${sim.penalty() / 100}%` : '') +
    (d.weather && s.extraDays
      ? `<br>Bad weather: every deadline is ${s.extraDays} day${s.extraDays === 1 ? '' : 's'} later`
      : '') +
    (d.cost ? `<br>${up(d.cost.thing)} up ${s.rise / 100}%. Some extra is locked up in case it climbs.` : '')
  );
}

// ---- inside the contract: the path the money takes, and the lines that just ran
function flow(d) {
  const li = ([t, sub, lit, no]) =>
      `<li class="${lit ? 'lit' : no ? 'no' : ''}"><b>${esc(t)}</b><span>${esc(sub)}</span></li>`,
    out = (n, side) =>
      `<ol>${n.map(li).join('')}</ol>${side.length ? `<ul aria-label="Other ways it can go"><li class="or">or</li>${side.map(li).join('')}</ul>` : ''}`;
  if (isKind()) {
    const on = ([t, sub, w]) => {
      const x = typeof w === 'function' ? ran && w(ran.r) : w,
        hit = !!ran && [].concat(x || []).includes(ran.fn);
      return [t, sub, hit && ran.r.ok, hit && !ran.r.ok];
    };
    return out(sim.flow.map(on), sim.side.map(on));
  }
  const f = ran?.fn,
    ok = ran?.r.ok,
    n = [],
    side = [],
    add = (t, sub, lit, no) => n.push([t, sub, lit, no]);
  if (d.kind === 'split') {
    add('A sale comes in', 'any amount', f === 'in');
    add(
      'The contract splits it',
      d.shares
        .map(x => (x.bps ? x.bps / 100 + '%' : ''))
        .filter(Boolean)
        .join(' / ') || 'by share',
      f === 'in' || f === 'release',
    );
    add('Each person collects', 'whenever they like', f === 'release' && ok, f === 'release' && !ok);
  } else {
    const ap = f === 'approve',
      go = ap && ok && !ran.r.vote;
    add('Money goes in', money(sim.total), f === 'fund' && ok, f === 'fund' && !ok);
    if (d.milestones) {
      add(
        d.votes
          ? `${d.votes.need} of ${d.votes.who.length} vote yes`
          : `${up(d.approver)} approve${d.approver === 'You' ? '' : 's'}`,
        'a person has to say it’s done',
        ap && ok,
        ap && !ok,
      );
      if (d.late) add('Late?', `minus ${d.late.rate / 100}% a ${d.late.every.unit}`, go && ran.r.cut > 0n);
      if (d.hold) add('Hold some back', `${d.hold.part / 100}% for ${sayDuration(d.hold.for)}`, go && ran.r.keep > 0n);
      add(
        `${up(d.payee)} ${d.payee === 'You' ? 'get' : 'gets'} paid`,
        d.kind === 'project' ? 'ready to take out any time' : 'by itself',
        go,
      );
      side.push([
        'Refund date passes',
        `${low(d.payer)} can take back the rest`,
        f === 'refund' && ok,
        f === 'refund' && !ok,
      ]);
      if (d.weather || d.cost)
        side.push([
          'Chainlink reports',
          [d.weather && 'weather moves the dates', d.cost && `${d.cost.thing} changes the price`]
            .filter(Boolean)
            .join(', '),
          f === 'onReport' && ok,
          f === 'onReport' && !ok,
        ]);
      if (d.judge)
        side.push([
          'Someone argues',
          `${low(d.judge)} decides`,
          ['freeze', 'rule'].includes(f) && ok,
          ['freeze', 'rule'].includes(f) && !ok,
        ]);
    } else {
      add('Time passes', 'the contract counts it', f === 'wait');
      add(
        `${up(d.payee)} ${d.payee === 'You' ? 'collect' : 'collects'}`,
        'what’s been earned',
        f === 'claim' && ok,
        f === 'claim' && !ok,
      );
      if (d.cancel)
        side.push([
          `${up(d.payer)} cancel${d.payer === 'You' ? '' : 's'}`,
          'the rest goes back',
          f === 'cancel' && ok,
          f === 'cancel' && !ok,
        ]);
    }
  }
  return out(n, side);
}
const MARK = { yes: '✓', nope: '–', no: '✕', wait: '…', skipped: '' };
function show() {
  const rows = ran && trace(R.code, ran.fn, ran.r);
  if (!rows) {
    $('trace').innerHTML =
      '<p>Press any button above. You’ll see every check the contract runs, in order, on the real line of code.</p>';
    return;
  }
  const { r, who, label } = ran,
    end = !r.ok
      ? 'Refused. Nothing changed, and no money moved.'
      : r.vote
        ? 'The vote counts. It isn’t enough yet, so no money moves.'
        : who === 'Chainlink'
          ? 'Every check passed, so the contract wrote it down and acted on it.'
          : 'Every check passed, so the contract did it. Nobody had to be asked.';
  $('trace').innerHTML =
    `<p><b>${esc(up(who))}</b> ${who === 'Chainlink' ? 'reported' : 'pressed'} “${esc(label)}”</p><ol>${rows.map((x, i) => `<li class="${x.state}" style="--i:${i}"><i>${x.check ? MARK[x.state] : x.state === 'yes' ? '→' : ''}</i><span>${esc(x.text)}</span><code><small>${x.line}</small>${esc(x.code)}</code></li>`).join('')}</ol><p class="end ${r.ok ? '' : 'no'}" style="--i:${rows.length}">${end}</p>`;
}

$('ex').innerHTML = EXAMPLES.map(([n], i) => `<button data-e="${i}">${n}</button>`).join('');
$('shelf').innerHTML = SCENARIOS.map(
  (x, i) =>
    `<button data-s="${i}"><small>${x.cat}${x.link ? '<em>Chainlink</em>' : ''}</small><b>${x.name}</b><span>${x.why}</span></button>`,
).join('');
$('shelf').onclick = e => {
  const b = e.target.closest('[data-s]');
  if (!b) return;
  $('deal').value = SCENARIOS[b.dataset.s].text;
  chatting = true;
  read();
  mark(b);
  $('deal').scrollIntoView({ block: 'center' });
};
const mark = b => {
  document.querySelectorAll('#shelf [aria-pressed]').forEach(x => x.removeAttribute('aria-pressed'));
  b?.setAttribute('aria-pressed', 'true');
};
$('more').onclick = e => {
  const k = e.target.closest('[data-x]')?.dataset.x;
  if (!k) return;
  const d = { ...R.deal },
    all = Object.keys(EXTRAS),
    have = all.every(x => d[x]),
    set = (x, on) => {
      if (!on) delete d[x];
      else d[x] ??= EXTRAS[x][1](d);
    };
  if (k === 'all') all.forEach(x => set(x, !have));
  else set(k, !d[k]);
  if (d.votes) delete d.approver;
  else d.approver ??= d.payer;
  d.kind = all.some(x => d[x]) ? 'project' : 'escrow';
  $('deal').value = restate(d);
  read();
  document.querySelector(`[data-x="${k}"]`)?.focus({ preventScroll: true });
};
$('ex').onclick = e => {
  const b = e.target.closest('[data-e]');
  if (b) {
    $('deal').value = EXAMPLES[b.dataset.e][1];
    read();
  }
};
$('deal').oninput = read;
$('notes').onclick = e => {
  const b = e.target.closest('[data-fix]');
  if (b) {
    $('deal').value = applyFix($('deal').value, { append: b.dataset.fix });
    read();
    $('deal').focus();
  }
};
$('out').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  const D = b.dataset;
  if ('r' in D) return reset();
  if (D.t) {
    sim.wait(Number(D.t));
    tick();
    note(b.textContent.replace('Skip', 'Skipped'));
    ran = { fn: 'wait', r: { ok: true } };
  } else if (D.in) {
    sim.deposit(BigInt(D.in));
    note(`A customer paid ${money(D.in)}.`);
    ran = { fn: 'in', r: { ok: true } };
  } else if (D.a) {
    const [i, j] = D.a.split(':'),
      n = JSON.parse($('who').dataset.names)[i],
      B = A[n][j],
      r = B.go();
    ran = { fn: B.fn, r, who: n, label: B.label };
    if (!r.ok) note(`Refused: ${WHY[r.why] || r.why}.`, true);
    else if (r.say) note(r.say);
    else if (r.vote) note(`${up(n)} voted yes. That’s ${r.vote} of ${R.deal.votes.need}.`);
    else if (r.froze) note(`${up(n)} stopped the deal. ${up(R.deal.judge)} has to decide.`);
    else if (r.thawed) note('The judge never answered, so the deal starts again.');
    else if (B.fn === 'rule')
      note(`${up(n)} gave ${money(r.amount)} to ${low(R.deal.payee)} and ${money(r.rest)} to ${low(R.deal.payer)}.`);
    else if (R.deal.kind === 'project' && B.fn === 'approve')
      note(
        `Approved. ${money(r.amount)} is ready for ${low(r.to)}.${r.cut ? ` ${money(r.cut)} came off for being late.` : ''}${r.extra ? ` That includes ${money(r.extra)} for ${R.deal.cost.thing}.` : ''}${r.keep ? ` ${money(r.keep)} is held back.` : ''}`,
      );
    else if (r.credit) note(`${money(r.amount)} is ready for ${low(r.to)} to take out.`);
    else note(r.to ? `${money(r.amount)} went to ${low(r.to)}.` : `${up(n)} put in ${money(r.amount)}.`);
  } else return;
  const key = D.a ? `[data-a="${D.a}"]` : D.t ? `[data-t="${D.t}"]` : '[data-in]';
  draw();
  document.querySelector(key)?.focus({ preventScroll: true });
};
$('copy').onclick = async e => {
  try {
    await navigator.clipboard.writeText(R.code);
    e.target.textContent = 'Copied';
  } catch {
    e.target.textContent = 'Select the text to copy';
  }
  setTimeout(() => (e.target.textContent = 'Copy'), 1600);
};
$('save').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([R.code]));
  a.download = /^contract (\w+)/m.exec(R.code)[1] + '.sol';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('deal').value = EXAMPLES[0][1];
read();

// ---- the chat. The AI proposes a sentence, build() decides if it's a deal.
const said = [],
  turns = [];
let asked = '',
  busy = false;
const bubble = (cls, html) => {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  $('talk').append(d);
  $('talk').scrollTop = 1e9;
  return d;
};
const chips = list =>
  `<div class="fx">${list.map(([t, k, v]) => `<button type="button" data-${k}="${esc(v)}">${esc(t)}</button>`).join('')}</div>`;
function present(deal, lead) {
  // show what the checker made of a sentence
  $('deal').value = deal;
  read();
  const r = R,
    q = r.issues.find(i => i.level === 'question'),
    bad = r.issues.filter(i => i.level === 'error');
  const made = invented(deal, said.join(' ')),
    odd = strangers(deal, said.join(' ')),
    notes = [
      ...(odd.length ? [`You didn’t mention ${odd.join(' or ')}. Check who’s in this deal.`] : []),
      ...(swapped(deal, said.join(' '))
        ? ['This deal has you in it, and you didn’t mention yourself. Check the names.']
        : []),
      ...(made.length
        ? [`You didn’t say ${made.map(n => n.toLocaleString('en-US')).join(' or ')}. Check it’s what you meant.`]
        : []),
      ...r.issues.filter(i => i.level === 'assumed').map(i => i.text),
    ];
  asked = '';
  if (r.ok) own = null;
  if (r.ok)
    bubble(
      'ai ok',
      `${lead ? esc(lead) : 'Your smart contract is written.'}<q>${esc(r.readback)}</q>${notes.map(n => `<small>${esc(n)}</small>`).join('')}${chips(
        [
          ['Read the terms', 'go', '#terms'],
          ['Play it through', 'go', '.play'],
          ['See the code', 'go', '.code'],
        ],
      )}`,
    );
  else if (bad.length)
    bubble(
      'ai er',
      `The checker won’t accept that yet: ${esc(bad[0].text)} ${own ? `Send that back to ${esc(own)} and it can fix it.${chips([['Copy that', 'tell', `aiAI’s checker refused it: ${bad.map(i => i.text).join(' ')} Use the exact wording from the instructions, and give me the whole deal again.`]])}` : 'Try saying it another way.'}`,
    );
  else if (q) {
    asked = q.text;
    bubble(
      'ai',
      `${lead ? esc(lead) + ' ' : ''}<b>${esc(q.text)}</b>${chips(q.fixes.map(f => [f.label, 'fix2', f.append]))}`,
    );
  }
}
let showProgress = () => {};
const chatbot = setupSwitch({
  bar: $('years'),
  about: $('era'),
  compare: $('versus'),
  scores: SCORES,
  lastMessage: () => $('msg').value.trim() || said.at(-1) || PROMPTS[1],
  // An accepted deal can still be the wrong deal, so say what's off about it, or ask.
  check(deal, message) {
    const { ok, issues } = build(deal);
    if (!ok) {
      const problem = issues.find(i => i.level === 'error') || issues.find(i => i.level === 'question');
      return { ok, text: `The checker says: ${problem?.text ?? 'this isn’t a deal.'}` };
    }
    const odd = [...strangers(deal, message), ...invented(deal, message).map(String)];
    if (swapped(deal, message)) odd.push('you');
    if (odd.length) return { ok: false, text: `It’s a valid contract, but you never mentioned ${odd.join(' or ')}.` };
    return { ok, text: 'It’s a valid contract. Is it the deal you meant?' };
  },
  onChange(version) {
    chatbot.restart((done, all) => showProgress(done, all));
    chatting = false;
    asked = '';
    own = null;
    turns.length = 0;
    said.length = 0;
    $('own').hidden = version.id !== 'now';
    $('talk').innerHTML = '';
    greet();
  },
});
let own = null; // set while someone is using their own AI
async function send(text) {
  text = own ? unwrap(text) : text.trim();
  if (!text || busy) return;
  busy = true;
  $('ask').querySelector('button').disabled = true;
  bubble('me', esc(text));
  said.push(text);
  turns.push({ who: 'person', text });
  $('msg').value = '';
  grow();
  const modern = chatbot.version.id === 'now';
  const exact = build(text); // already an exact deal: no AI needed
  if ((modern || own) && exact.deal && (own || !exact.issues.some(i => i.level === 'error'))) {
    chatting = true;
    present(text);
  } else {
    const wait = bubble('ai dots', '<i></i><i></i><i></i>');
    showProgress = (done, all) => {
      wait.className = 'ai';
      wait.textContent = `Downloading the ${chatbot.version.id} model: ${Math.round(done / 1e6)} of ${Math.round(all / 1e6)} MB`;
    };
    let a;
    try {
      a = await chatbot.say(text, { deal: chatting ? $('deal').value : '', asked, history: turns.slice(-6) });
    } catch (error) {
      a = { error: error.message === 'Failed to fetch' ? 'I can’t reach the AI right now.' : error.message };
    }
    wait.remove();
    if (a.reply) turns.push({ who: 'you', text: a.reply });
    if (a.error)
      bubble(
        'ai er',
        `${esc(a.error)} You can still write an exact deal, like “Pay Ana $500 when the design is approved. Refund me after 30 days.”`,
      );
    else if (a.deal) {
      chatting = true;
      present(a.deal, a.reply);
    } else bubble('ai', esc(a.reply));
  }
  if (exact.deal) chatting = true;
  busy = false;
  $('ask').querySelector('button').disabled = false;
}
let chatting = false;
const grow = () => {
  const m = $('msg');
  m.style.height = 'auto';
  m.style.height = m.scrollHeight + 4 + 'px';
  m.style.overflowY = m.scrollHeight > 140 ? 'auto' : 'hidden';
};
$('msg').oninput = grow;
$('msg').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send($('msg').value);
  }
};
$('ask').onsubmit = e => {
  e.preventDefault();
  send($('msg').value);
};
$('talk').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  const D = b.dataset;
  if (D.tell) {
    navigator.clipboard?.writeText(D.tell).then(
      () => {
        b.textContent = 'Copied';
      },
      () => {
        b.textContent = D.tell;
      },
    );
    return;
  }
  if (D.say) send(D.say);
  else if (D.go) document.querySelector(D.go).scrollIntoView();
  else if (D.fix2) {
    bubble('me', esc(b.textContent));
    said.push(b.textContent);
    present(applyFix($('deal').value, { append: D.fix2 }));
  }
};
setup({
  box: $('own'),
  system: SYSTEM,
  state: () => ({ message: $('msg').value.trim() || said.at(-1) || '', deal: chatting ? $('deal').value : '' }),
  onOpen(name, copied) {
    own = name || 'your AI';
    bubble(
      'ai',
      `${name ? `${name} is open in a new tab. ${copied ? 'If its box is empty, paste. The prompt is already copied.' : ''}` : copied ? 'Copied. Paste it into any AI you like.' : 'Your browser didn’t let me copy that. Try one of the other buttons.'} When it gives you the finished deal, <b>paste it here</b> and I’ll check it and write the contract.`,
    );
    $('msg').value = '';
    $('msg').placeholder = 'Paste the finished deal here';
  },
});
const HELLO = {
  2019: 'Hello! I can hold a payment until work is done, pay on a schedule, vest shares or split sales. What do you need?',
  2020: 'Hello! Tell me who pays, how much and when. I’ll look for the details in what you write.',
  2022: 'Describe your deal in one message. I won’t remember it afterwards.',
  2023: 'Hi! Tell me about your deal and I’ll write it up.',
  now: 'Hi, I’m aiAI. Tell me who’s paying whom, how much, and what has to happen first. I’ll write the smart contract.',
};
const TRY = [PROMPTS[1], 'pay ana 500 when the logo is done, refund me after 30 days'];
function greet() {
  const { id } = chatbot.version;
  bubble('ai', HELLO[id] + chips((id === 'now' ? PROMPTS : TRY).map(p => [p, 'say', p])));
}
greet();

// ---- what you keep
const FEES = {
  fiverr: ['Fiverr', j => j * 0.2],
  upwork: ['Upwork', j => j * 0.15],
  escrow: ['Escrow.com', j => Math.max(50, j * 0.026)],
};
const whole = n => '$' + Math.round(n).toLocaleString('en-US');
function calc() {
  const job = Number($('c1').value),
    n = Number($('c2').value),
    [name, fee] = FEES[document.querySelector('[name=f]:checked').value],
    year = fee(job) * n * 12,
    made = job * n * 12;
  $('o1').textContent = whole(job);
  $('o2').textContent = n;
  $('keep').textContent = whole(year);
  $('cmp').innerHTML =
    `<div>${name} takes ${whole(year)} of your ${whole(made)}<span style="--w:${(year / made) * 100}%"></span></div><div>aiAI takes $0<span style="--w:0%"></span></div>`;
}
['c1', 'c2'].forEach(i => ($(i).oninput = calc));
document.querySelectorAll('[name=f]').forEach(r => (r.onchange = calc));
calc();

// ---- who it's for
const USES = [
  [
    'Freelancers and contractors',
    'The client’s money is in before you start, and each approved step pays you the same minute. You can say yes to people you’ve never met.',
    0,
    '#ffe552',
  ],
  [
    'Bands and creators',
    'Every sale splits itself the moment it lands. You spend the time making the next thing instead of doing the sums.',
    2,
    '#bdebd6',
  ],
  [
    'Coaches and consultants',
    'The whole retainer is locked in up front, and you collect your share every month. No invoices and no gaps between them.',
    4,
    '#a9dcff',
  ],
  [
    'People who sell things',
    'The buyer’s money is locked before you hand over the keys, so you can take the best offer and not only the safest one.',
    1,
    '#ffc08f',
  ],
  [
    'Co-founders',
    'Shares are earned by staying. If someone leaves in month eight, what they didn’t earn comes back to the company.',
    3,
    '#d9c8ff',
  ],
  [
    'The one who’s paying',
    'If the work never shows up, you take your money back on the date you set. That’s easier to agree to than a deposit.',
    0,
    '#e8eef6',
  ],
];
$('uses').innerHTML = USES.map(
  ([t, d, e, b]) =>
    `<article style="--b:${b}"><h3>${t}</h3><p>${d}</p><button data-use="${e}">Try this deal</button></article>`,
).join('');
$('uses').onclick = e => {
  const b = e.target.closest('[data-use]');
  if (b) {
    $('deal').value = b.dataset.use[0] === 's' ? SCENARIOS[b.dataset.use.slice(1)].text : EXAMPLES[b.dataset.use][1];
    read();
    $('write').scrollIntoView();
  }
};

// ---- install as an app, where the browser offers it
let ask;
addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  ask = e;
  $('install').hidden = false;
});
$('install').onclick = () => {
  ask?.prompt();
  $('install').hidden = true;
};
