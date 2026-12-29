// The playable demo. Every payment and every refusal here comes from the same rules engine as the contracts:
// each level is a sentence that goes through build() and simulate(), not a scripted cartoon.
import { build, sayMoney, simulate } from './src/index.js';
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const root = document.getElementById('game'),
  $ = s => root.querySelector(s),
  $$ = s => [...root.querySelectorAll(s)];
const usd = a => sayMoney(a, 'usd'),
  nap = ms => new Promise(r => setTimeout(r, calm ? 0 : ms));
const DAY = 86400;

// ---- drawing: four original characters and a safe
const LOOK = {
  Ana: ['#ffb48a', '#7a2f1c', 'M12 34Q10 8 40 8T68 34L62 26Q40 18 18 26Z'],
  Ben: ['#e8a878', '#0d2440', 'M14 24Q18 8 40 9T66 24L60 20H20Z'],
  Cara: ['#c98a5e', '#4b36b8', 'M8 44Q4 6 40 6T72 44L64 46Q66 24 40 22T16 46Z'],
  Dev: ['#f0c49c', '#1763c6', 'M16 22L22 8 32 14 40 5 48 14 58 8 64 22Z'],
  Thief: ['#d9dee6', '#111', 'M10 26Q14 4 40 4T70 26Z'],
};
const MOUTH = { happy: 'M30 53Q40 63 50 53', flat: 'M31 56H49', sad: 'M30 59Q40 50 50 59', wow: 'M36 53h8v8h-8z' };
const face = (n, mood = 'flat') => {
  const [skin, hair, top] = LOOK[n];
  return `<svg viewBox="0 0 80 80" aria-hidden="true"><rect x="13" y="14" width="54" height="58" rx="22" fill="${skin}"/><path d="${top}" fill="${hair}"/>${n === 'Thief' ? '<rect x="13" y="33" width="54" height="14" fill="#111"/><circle cx="30" cy="40" r="4" fill="#fff"/><circle cx="50" cy="40" r="4" fill="#fff"/>' : '<circle cx="30" cy="41" r="3.6" fill="#0d2440"/><circle cx="50" cy="41" r="3.6" fill="#0d2440"/>'}<path d="${MOUTH[mood]}" fill="${mood === 'wow' ? '#0d2440' : 'none'}" stroke="#0d2440" stroke-width="3.5" stroke-linecap="round"/></svg>`;
};
const SAFE =
  '<svg viewBox="0 0 160 140" aria-hidden="true"><path d="M26 128v10M134 128v10" stroke="#0d2440" stroke-width="12"/><rect x="6" y="6" width="148" height="124" rx="16" fill="#0d2440"/><rect x="18" y="18" width="124" height="100" rx="8" fill="#ffe552"/><g class="dial"><circle cx="80" cy="68" r="30" fill="#fff" stroke="#0d2440" stroke-width="7"/><path d="M80 44v48M56 68h48" stroke="#0d2440" stroke-width="7" stroke-linecap="round"/></g><path d="M128 48v40" stroke="#0d2440" stroke-width="8" stroke-linecap="round"/></svg>';

function stage(people, vault = true) {
  const card = p =>
    `<div class="gw" data-w="${p.n}"><span class="gf">${face(p.n, p.mood)}</span><b>${p.label || p.n}</b>${p.money === undefined ? '' : `<i>${usd(p.money)}</i>`}<em></em></div>`;
  const [l, r] = [people.filter(p => p.side === 'l'), people.filter(p => p.side !== 'l')];
  $('.stage').innerHTML =
    `<div class="gs">${l.map(card).join('')}</div>${vault ? `<div class="gv" data-w="safe"><span class="gsafe">${SAFE}</span><b>The contract</b><i>$0</i></div>` : '<div class="gv gone"></div>'}<div class="gs">${r.map(card).join('')}</div><span class="day">Day 0</span>`;
}
const el = n => $(`[data-w="${n}"]`);
const cash = (n, a) => {
  const i = el(n)?.querySelector('i');
  if (i) i.textContent = usd(a);
};
const mood = (n, m) => (el(n).querySelector('.gf').innerHTML = face(n, m));
const says = (n, t) => {
  const e = el(n)?.querySelector('em');
  if (e) {
    e.textContent = t;
    e.className = t ? 'on' : '';
  }
};
async function fly(from, to, n = 6) {
  const S = $('.stage'),
    a = el(from),
    b = el(to);
  if (calm || !a || !b) return;
  const o = S.getBoundingClientRect(),
    at = x => {
      const r = (x.querySelector('svg') || x).getBoundingClientRect();
      return [r.x - o.x + r.width / 2 - 11, r.y - o.y + r.height / 2 - 11];
    },
    [x0, y0] = at(a),
    [x1, y1] = at(b);
  await Promise.all(
    Array.from({ length: n }, (_, i) => {
      const c = document.createElement('span');
      c.className = 'coin';
      c.textContent = '$';
      S.append(c);
      return c
        .animate(
          [
            { transform: `translate(${x0}px,${y0}px) scale(.6)` },
            {
              transform: `translate(${(x0 + x1) / 2}px,${Math.min(y0, y1) - 46 - (i % 3) * 14}px) scale(1.15)`,
              offset: 0.5,
            },
            { transform: `translate(${x1}px,${y1}px) scale(.6)` },
          ],
          { duration: 620, delay: i * 70, easing: 'ease-in-out', fill: 'both' },
        )
        .finished.then(() => c.remove());
    }),
  );
}
const shake = () =>
  !calm &&
  $('.gsafe')?.animate(
    [0, -9, 9, -7, 7, -3, 0].map(x => ({ transform: `translateX(${x}px)` })),
    { duration: 380 },
  );
const spin = () =>
  !calm &&
  $('.dial')?.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(180deg)' }], {
    duration: 500,
    easing: 'ease-in-out',
  });
async function days(from, to) {
  const d = $('.day'),
    steps = calm ? 1 : Math.min(30, to - from);
  for (let i = 1; i <= steps; i++) {
    d.textContent = 'Day ' + Math.round(from + ((to - from) * i) / steps);
    await nap(38);
  }
}

let run = 0; // leaving a level cancels whatever it was in the middle of
function tell(text, buttons = [], extra = '') {
  $('.say').innerHTML =
    `<p>${text}</p>${extra}<div class="gb">${buttons.map(([t], i) => `<button data-i="${i}">${t}</button>`).join('')}</div>`;
  return new Promise(res => {
    $$('.gb button').forEach(
      (b, i) =>
        (b.onclick = () => {
          $$('.gb button').forEach(x => (x.disabled = true));
          res(buttons[i][1]);
        }),
    );
  });
}
const alive = id => {
  if (id !== run) throw 'left';
};

// ---- level 1: the freelancer
const ends = {
  shake: ['A handshake', null],
  ben: ['A contract, and the client approves', null],
  cara: ['A contract, and someone neutral approves', null],
};
const found = () =>
  `<ul class="ends">${Object.values(ends)
    .map(([n, v]) => `<li class="${v === null ? '' : 'got'}"><span>${n}</span><b>${v === null ? '?' : usd(v)}</b></li>`)
    .join('')}</ul>`;
async function freelancer(id) {
  stage(
    [
      { n: 'Ben', side: 'l', label: 'Ben, the client', mood: 'happy' },
      { n: 'Ana', label: 'You', mood: 'happy', money: 0n },
    ],
    false,
  );
  const how = await tell(
    'You’re a web designer. Ben wants a site for <b>$2,000</b>. You’ve never worked with him. How do you start?',
    [
      ['Shake on it', 0],
      ['Put the money in a contract first', 1],
    ],
  );
  alive(id);
  let kept;
  if (!how) {
    await tell('He seems nice. You start with the wireframes.', [['Deliver the wireframes']]);
    alive(id);
    await days(0, 12);
    await fly('Ben', 'Ana', 3);
    cash('Ana', 500000000n);
    says('Ben', 'Great!');
    await tell('He pays $500. So far, so good. Three weeks later the site is finished.', [['Deliver the site']]);
    alive(id);
    await days(12, 33);
    says('Ben', '…');
    el('Ben').classList.add('ghost');
    mood('Ana', 'flat');
    await tell('No reply. You send the invoice again.', [['Wait'], ['Send another email']]);
    alive(id);
    await days(33, 90);
    mood('Ana', 'sad');
    says('Ben', '');
    ends.shake[1] = kept = 500000000n;
    await tell(
      'Day 90. Ben has your website. You have <b>$500 of the $2,000</b>, and nobody is holding the rest.',
      [['Play it again']],
      found(),
    );
    return;
  }
  const who = await tell(
    'Good call. Ben pays before you start, and the contract holds it. <b>Who decides the work is done?</b>',
    [
      ['Ben does', 'Ben'],
      ['Cara, a designer you both trust', 'Cara'],
    ],
  );
  alive(id);
  const { deal, readback } = build(
      `Ben pays Ana $500 when the wireframes are approved, then $1,500 when the site is live. ${who} approves. Refund Ben after 90 days.`,
    ),
    sim = simulate(deal);
  stage([
    { n: 'Ben', side: 'l', label: 'Ben, the client', mood: 'happy' },
    ...(who === 'Cara' ? [{ n: 'Cara', side: 'l', label: 'Cara, approves', mood: 'flat' }] : []),
    { n: 'Ana', label: 'You', mood: 'happy', money: 0n },
  ]);
  await tell(`The deal, in full:<q>${readback}</q>`, [['Ben puts in the money']]);
  alive(id);
  sim.fund('Ben');
  await fly('Ben', 'safe', 9);
  spin();
  cash('safe', sim.state.held);
  await tell(
    'All $2,000 is locked in. You can see it. Ben can’t take it back early, and you can’t take it before the work is approved.',
    [['Deliver the wireframes']],
  );
  alive(id);
  await days(0, 12);
  sim.wait(12 * DAY);
  let r = sim.approve(who, 0);
  says(who, 'Approved');
  spin();
  await fly('safe', 'Ana', 4);
  cash('safe', sim.state.held);
  cash('Ana', sim.state.paid.Ana);
  await tell(`${who} approves. <b>${usd(r.amount)}</b> lands in your wallet the same minute. No invoice.`, [
    ['Deliver the site'],
  ]);
  alive(id);
  await days(12, 33);
  sim.wait(21 * DAY);
  says(who, '');
  says('Ben', '…');
  el('Ben').classList.add('ghost');
  mood('Ana', 'flat');
  if (who === 'Cara') {
    await tell('Ben goes quiet. Last time that was the end of it.', [['Ask Cara to look at the site']]);
    alive(id);
    r = sim.approve('Cara', 1);
    mood('Cara', 'happy');
    says('Cara', 'Looks great');
    spin();
    await fly('safe', 'Ana', 9);
    cash('safe', sim.state.held);
    cash('Ana', sim.state.paid.Ana);
    mood('Ana', 'happy');
    says('Ana', 'Paid!');
    ends.cara[1] = sim.state.paid.Ana;
    await tell(
      `Cara approves it. <b>${usd(r.amount)}</b> is yours, and Ben never had to answer an email. You made the full <b>${usd(ends.cara[1])}</b> in 33 days.`,
      [['Play it again']],
      found(),
    );
  } else {
    await tell('Ben goes quiet. He’s the only one who can approve, so the money sits there.', [
      ['Wait for Ben'],
      ['Try to approve it yourself', 'try'],
    ]).then(async x => {
      if (x === 'try') {
        alive(id);
        sim.approve('Ana', 1);
        shake();
        says('safe', '');
        await tell('<b class="no">Refused. Only Ben can approve.</b> Those were the terms.', [['Wait for Ben']]);
      }
    });
    alive(id);
    await days(33, 90);
    sim.wait(57 * DAY);
    r = sim.refund('Ben');
    el('Ben').classList.remove('ghost');
    await fly('safe', 'Ben', 9);
    cash('safe', sim.state.held);
    mood('Ana', 'sad');
    ends.ben[1] = sim.state.paid.Ana;
    await tell(
      `Day 90, the refund date. <b>${usd(r.amount)} goes back to Ben.</b> The contract did exactly what you agreed to. The terms were the problem: don’t let the payer be the only judge.`,
      [['Play it again']],
      found(),
    );
  }
}

// ---- level 2: the band
async function band(id) {
  const { deal, readback } = build('Split every sale 50% to Ana, 30% to Ben and 20% to Cara.'),
    sim = simulate(deal),
    GOAL = 1500000000n;
  stage([
    { n: 'Ana', label: 'Ana, sings', mood: 'flat', money: 0n },
    { n: 'Ben', label: 'Ben, drums', mood: 'flat', money: 0n },
    { n: 'Cara', label: 'Cara, art', mood: 'flat', money: 0n },
  ]);
  $('.day').textContent = '$0 of $1,500';
  $('.stage').classList.add('band');
  const jobs = [
    ['Sell a T-shirt, $30', 30000000n],
    ['Song gets streamed, $4', 4000000n],
    ['Play a show, $600', 600000000n],
    ['Sell a poster, $15', 15000000n],
  ];
  let msg = `Three friends, one band, no manager. The deal:<q>${readback}</q>Earn <b>$1,500</b> and watch where it goes.`;
  while (sim.state.received < GOAL) {
    const x = await tell(
      msg,
      jobs.map(([t, a]) => [t, a]),
    );
    alive(id);
    sim.deposit(x);
    cash('safe', sim.state.held);
    spin();
    await nap(220);
    const got = deal.shares.map((s, i) => sim.release(i));
    await Promise.all(deal.shares.map((s, i) => fly('safe', s.to, Math.max(1, Math.round(s.share / 1200)))));
    cash('safe', sim.state.held);
    deal.shares.forEach(s => cash(s.to, sim.state.paid[s.to]));
    $('.day').textContent = `${usd(sim.state.received)} of $1,500`;
    msg = `${usd(x)} came in. Ana got ${usd(got[0].amount)}, Ben ${usd(got[1].amount)}, Cara ${usd(got[2].amount)}. Nobody had to ask.`;
  }
  ['Ana', 'Ben', 'Cara'].forEach(n => mood(n, 'happy'));
  await tell(
    `<b>${usd(sim.state.received)} earned, every cent split on the spot.</b> No spreadsheet, no “I’ll send it Friday”, and no friend holding everyone else’s money.`,
    [['Play it again']],
  );
}

// ---- level 3: the break-in
async function heist(id) {
  const { deal } = build(
    'Ben pays Ana $500 when the wireframes are approved, then $1,500 when the site is live. Cara approves. Refund Ben after 90 days.',
  );
  const sim = simulate(deal);
  sim.fund('Ben');
  stage([{ n: 'Thief', side: 'l', label: 'You', mood: 'happy', money: 0n }]);
  cash('safe', sim.state.held);
  $('.day').textContent = '6 ways in';
  const late = () => {
      const s = simulate(deal);
      s.fund('Ben');
      s.wait(91 * DAY);
      return s.approve('Cara', 0);
    },
    twice = () => {
      const s = simulate(deal);
      s.fund('Ben');
      s.approve('Cara', 0);
      return s.approve('Cara', 0);
    };
  const ways = [
    ['Approve it as a stranger', () => sim.approve('Thief', 1), 'Only Cara can approve.'],
    [
      'Pretend to be Ben and take a refund early',
      () => sim.refund('Ben'),
      'Even Ben can’t have a refund before day 90.',
    ],
    ['Have the payee approve herself', () => sim.approve('Ana', 1), 'Ana doesn’t get to judge her own work.'],
    ['Get one step paid twice', twice, 'Each step pays once.'],
    ['Approve after the deadline', late, 'After day 90 the money can only go back to Ben.'],
    ['Invent a third payment', () => sim.approve('Cara', 2), 'There are only two steps in this deal.'],
  ];
  let msg = 'There’s <b>$2,000</b> in this contract and none of it is yours. Steal it.';
  const left = [...ways];
  while (left.length) {
    const w = await tell(
      msg,
      left.map(w => [w[0], w]),
    );
    alive(id);
    left.splice(left.indexOf(w), 1);
    const r = w[1]();
    shake();
    await nap(300);
    mood('Thief', left.length > 2 ? 'flat' : 'sad');
    $('.day').textContent = left.length ? `${left.length} ${left.length === 1 ? 'way' : 'ways'} left` : 'Held';
    msg = r.ok ? 'It worked. That’s a bug, please report it.' : `<b class="no">Refused.</b> ${w[2]}`;
  }
  await tell(
    `${msg}<br><b>Six tries, $0 stolen.</b> These are the real rules, not a script. To be fair, other people’s contracts have lost money to bugs, and this one hasn’t been audited. Test before you trust it.`,
    [['Try again']],
  );
}

// ---- level 4: the co-founder
async function founder(id) {
  const { deal, readback } = build('Vest $48,000 to Dev over 4 years with a 1 year cliff. I can cancel anytime.');
  stage([
    { n: 'Ana', side: 'l', label: 'You', mood: 'flat', money: 0n },
    { n: 'Dev', label: 'Dev, co-founder', mood: 'happy', money: 0n },
  ]);
  tell(
    `You bring in a co-founder and promise him <b>$48,000</b> of the company’s money. Then he quits. When?<q>${readback}</q>`,
    [],
    '<label class="sl"><input type="range" min="0" max="48" value="8" aria-label="Month Dev quits"><span></span></label>',
  );
  const s = $('.sl input'),
    out = $('.sl span'),
    note = document.createElement('p');
  note.className = 'nt';
  $('.say').append(note);
  const show = () => {
    alive(id);
    const m = Number(s.value),
      sim = simulate(deal);
    sim.fund('You');
    sim.wait(Math.round((m / 48) * 4 * 365) * DAY);
    const kept = sim.earned();
    sim.cancel('You');
    if (kept) sim.claim('Dev');
    out.textContent = m === 48 ? 'He stays all 4 years' : `He quits in month ${m}`;
    cash('safe', sim.state.held);
    cash('Dev', (kept / 1000000n) * 1000000n);
    cash('Ana', ((sim.state.back + 999999n) / 1000000n) * 1000000n);
    $('.day').textContent = `Month ${m}`;
    mood('Dev', kept ? 'happy' : 'sad');
    mood('Ana', m === 48 ? 'happy' : 'flat');
    note.innerHTML =
      m < 12
        ? 'He leaves before the first year is up, so he gets <b>nothing</b> and all $48,000 comes back to you.'
        : m === 48
          ? 'He earned all of it. The contract is empty and you’re even.'
          : `He keeps the <b>${usd((kept / 1000000n) * 1000000n)}</b> he earned. The other <b>${usd(((sim.state.back + 999999n) / 1000000n) * 1000000n)}</b> comes back to you. No lawyers, no argument.`;
  };
  s.oninput = show;
  show();
}

const LEVELS = [
  ['The freelancer', freelancer],
  ['The band', band],
  ['The break-in', heist],
  ['The co-founder', founder],
];
$('.tabs').innerHTML = LEVELS.map(
  ([n], i) => `<button data-l="${i}" aria-pressed="${!i}"><small>Level ${i + 1}</small>${n}</button>`,
).join('');
async function start(i) {
  const id = ++run;
  $$('.tabs button').forEach((b, j) => b.setAttribute('aria-pressed', i === j));
  $('.stage').classList.remove('band');
  try {
    while (id === run) {
      await LEVELS[i][1](id);
      if (LEVELS[i][1] === founder) return;
    }
  } catch (e) {
    if (e !== 'left') throw e;
  }
}
$('.tabs').onclick = e => {
  const b = e.target.closest('[data-l]');
  if (b) start(Number(b.dataset.l));
};
start(0);
