// The deal at the top of the page: the AI or the switches write it, and then a year of real hours runs through it.
import { setup, unwrap } from '../src/handoff.js';
import { wire } from '../src/terms.js';
import { ENERGY } from '../src/prompt.js';
import { invented } from '../src/guard.js';
import { CLAUSES, agreement, decisions, parse, restate, sheet, solidity, usd as dollars } from './agreement.js';
import { clock } from './model.js';
import { HOURS, START, load, local, say } from './year.js';

const $ = id => document.getElementById(id),
  esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]),
  n0 = x => Math.round(x).toLocaleString('en-US');
const cash = b => {
    const x = Number(b) / 1e6;
    return (x < 0 ? '−$' : '$') + Math.abs(Math.round(x)).toLocaleString('en-US');
  },
  each = p => {
    const x = Number(p) / 1e6;
    return (x < 0 ? '−$' : '$') + Math.abs(x).toFixed(2);
  };
const data = load(await (await fetch(new URL('caiso.json', import.meta.url))).json()),
  PRICE = data.price.SP15.map(x => BigInt(Math.round(x * 1e6)));
const byId = Object.fromEntries(CLAUSES.map(c => [c.id, c])),
  NEED = ['size', 'price', 'margin'],
  WHO = ['You', 'The wind farm'];
let deal = parse(
    'Buy 100 MW of wind for 12 months. The price is fixed at $40. Each side leaves $4,000,000, and tops up within 3 days if it falls below $2,000,000.',
  ).deal,
  code,
  R,
  scan,
  timer;

// What a lawyer would open with, sized to the deal.
const usual = d => ({
  stop: 0,
  cap: 10000,
  most: d.size.mw * 2,
  promise: { mwh: d.size.mw * 550, rate: 2000, cap: d.size.mw * 1e6 },
  storm: true,
  dispute: 10,
  missing: 5,
  exit: { days: 30, fee: d.size.mw * 2e5 },
});

/* ---- one run through the year */
function world(d) {
  const clk = clock(START - 1),
    shape = data[d.size.fuel + 'SP15'],
    hole = [0, 0],
    storm = [0, 0],
    inside = (r, h) => h >= r[0] && h < r[1];
  const fd = {
    read: (s, h) => {
      const i = h - START;
      return inside(hole, h)
        ? { ok: false, why: 'not final' }
        : {
            ok: true,
            value: s === 1 ? PRICE[i] : inside(storm, h) ? 0n : BigInt(Math.round(shape[i] * d.size.mw * HOURS * 1000)),
          };
    },
  };
  const m = agreement(clk, fd, d, START);
  m.join(0);
  m.join(1);
  const w = {
    d,
    clk,
    m,
    hole,
    storm,
    log: [],
    days: [],
    first: {},
    last: null,
    stuck: false,
    broke: false,
    asking: null,
    topped: [0n, 0n],
    paid: 0n,
  };
  const note = (text, bad) => w.log.unshift([m.state.nextHour, text, bad]),
    S = m.state,
    name = i => (i ? `The ${d.size.fuel} farm` : 'You');
  w.note = note;
  w.name = name;
  w.tidy = () => {
    // everything the two sides would do by themselves
    while (S.paidBills < S.bills.length) {
      const r = m.pay();
      if (!r.ok) break;
      const x = r.toBuyer;
      w.paid += x > 0n ? x - r.short : x + r.short;
      note(
        `Bill ${r.bill + 1}: ${x === 0n ? 'nobody owes anything' : x > 0n ? `the farm pays you ${cash(x - r.short)}` : `you pay the farm ${cash(-x - r.short)}`}.${r.short ? ` ${cash(r.short)} goes unpaid.` : ''}`,
        r.short > 0n,
      );
    }
    if (S.status !== 'Live') return;
    for (const i of [0, 1])
      if (S.calledAt[i]) {
        w.first.margin ??= S.nextHour;
        if (i === 1 && w.broke) {
          if (m.endForNoTopUp(0).ok)
            note('The farm never topped up, so you end the deal and keep what’s left of its minimum.', true);
        } else {
          const x = m.state.held[i],
            add = m.state.held[i] < 0n ? 0n : BigInt(d.margin.amount) * 10000n - x;
          m.topUp(i, add);
          w.topped[i] += add;
          note(`${name(i)} fell to ${cash(x)} and ${i ? 'adds' : 'add'} ${cash(add)}.`);
        }
      }
  };
  w.step = () => {
    if (S.status !== 'Live' || w.asking) return false;
    clk.t = Math.max(clk.t, (S.nextHour + 1) * 3600);
    w.tidy();
    if (S.status !== 'Live') return false;
    let r = m.hour();
    if (!r.ok && r.why === 'waiting for data') {
      clk.t = (S.nextHour + 1) * 3600 + d.missing * 86400;
      r = m.hour();
    }
    if (!r.ok) {
      if (!w.stuck) note('The price never came, and this deal doesn’t say what to do. Everything waits.', true);
      w.stuck = true;
      return false;
    }
    w.stuck = false;
    w.last = r;
    const day = Math.floor((r.hour - START) / 24);
    w.days[day] = (w.days[day] || 0) + Number(r.toBuyer) / 1e6;
    for (const k in r.did) w.first[k] ??= r.hour;
    const b = S.bills.at(-1);
    if (b && b.madeAt === clk.t && b.damages > 0n) {
      w.first.promise ??= r.hour;
      note(
        `The farm made ${n0(Number(b.made) / 1000)} of the ${n0(Number(b.target) / 1000)} MWh it promised. ${cash(b.damages)} goes on the bill.`,
      );
    }
    if (S.status === 'Over') {
      note(`The deal is over after ${n0(S.nextHour - START)} hours.`);
      clk.t += 61 * 86400;
      w.tidy();
    }
    return S.status === 'Live';
  };
  return w;
}

/* ---- the deal */
let drawSheet; // the term sheet, redrawn whenever the deal changes
function showCode(fn) {
  const e = [...$('live').children],
    at = e.findIndex(x => x.textContent.startsWith(`    function ${fn}(`));
  e.forEach(x => x.classList.remove('hit'));
  if (at < 0) return;
  const to = e.findIndex((x, i) => i > at && x.textContent === '    }');
  let top = at;
  while (/^ {4}\/\//.test(e[top - 1].textContent)) top--;
  for (let i = top; i <= to; i++) e[i].classList.add('hit');
  $('live').previousElementSibling.previousElementSibling.scrollIntoView();
  $('live').scrollTop = e[top].offsetTop - e[0].offsetTop - 20;
  $('live').focus({ preventScroll: true });
}
function setDeal(d) {
  const o = {};
  for (const c of CLAUSES) if (c.id in d) o[c.id] = d[c.id];
  deal = o;
  code = solidity(deal);
  $('clauses').innerHTML = CLAUSES.map(c => {
    const on = c.id in deal,
      u = on ? deal[c.id] : usual(deal)[c.id];
    return NEED.includes(c.id)
      ? `<label class="fix"><input type="checkbox" checked disabled aria-label="${c.name}"><span>${esc(c.say(u))}</span><span class="l">${c.law}</span></label>`
      : `<label class="${on ? '' : 'off'}"><input type="checkbox" data-c="${c.id}" ${on ? 'checked' : ''}><span>${esc(c.say(u))}</span><span class="l">${c.law}</span></label>`;
  }).join('');
  const all = CLAUSES.every(c => c.id in deal);
  $('lawyers').textContent = all ? 'Send the lawyers home' : 'Send in the lawyers';
  $('count').innerHTML =
    `<p><b>${Object.keys(deal).length}</b>terms</p><p><b>${decisions(code.code)}</b>decisions in the code</p><p><b>${code.code.split('\n').length - 1}</b>lines</p>`;
  const paint = t =>
    esc(t).replace(
      /(\/\/.*)|(&quot;.*?&quot;)|\b(contract|interface|struct|enum|function|constructor|event|external|public|private|view|constant|immutable|indexed|returns|return|require|emit|if|else|for|try|catch|storage|memory)\b|\b(address|uint256|int256|bool|bytes)\b/g,
      (m, c, q, w) => `<span class="${c ? 'c' : q ? 'q' : w ? 'w' : 't'}">${m}</span>`,
    );
  $('live').innerHTML = code.lines
    .map(
      l =>
        `<div data-l="${l.clause}" class="${l.clause && !NEED.includes(l.clause) ? 'own' : ''}">${paint(l.text) || ' '}</div>`,
    )
    .join('');
  drawSheet ??= wire($('sheet'), { get: () => sheet(deal), show: showCode });
  drawSheet();
  $('remix2').href =
    'https://remix.ethereum.org/#code=' + btoa(unescape(encodeURIComponent(code.code))).replace(/=+$/, '') + '&lang=en';
  scan = world(deal);
  while (scan.step());
  restart(); // a silent run finds the moments worth jumping to
}
$('clauses').onchange = e => {
  const id = e.target.dataset.c;
  if (!id) return;
  const d = { ...deal };
  if (e.target.checked) d[id] = usual(d)[id];
  else delete d[id];
  setDeal(d);
  $('clauses').querySelector(`[data-c=${id}]`).focus({ preventScroll: true });
};
$('lawyers').onclick = () => {
  const all = CLAUSES.every(c => c.id in deal);
  setDeal(all ? Object.fromEntries(NEED.map(k => [k, deal[k]])) : { ...usual(deal), ...deal });
};

/* ---- the picture */
const MOMENT = {
  price: 'the price rule first pays',
  stop: 'the price goes negative',
  cap: 'the farm hits its limit',
  most: 'the volume limit cuts in',
  promise: 'the farm falls short',
  margin: 'someone has to top up',
};
function rules() {
  const d = deal,
    x = R.last,
    S = R.m.state,
    did = x?.did || {},
    P = x && !x.skipped,
    side = P && x.first > 0n;
  const t = {
    size: () =>
      x ? `Hour ${n0(x.hour - START + 1)} of ${n0(S.endHour - START)}.` : `${n0(S.endHour - START)} hours to go.`,
    price: () =>
      !P
        ? ''
        : !x.first
          ? `${each(x.price)} is inside your range. Nobody owes anything.`
          : side
            ? `${each(x.price)} is above ${dollars(d.price.high)}. The farm owes you ${each(x.first)} per MWh.`
            : `${each(x.price)} is below ${dollars(d.price.low)}. You owe the farm ${each(-x.first)} per MWh.`,
    stop: () =>
      !P
        ? ''
        : did.stop
          ? `Below ${dollars(d.stop)}, so nobody pays after all.`
          : x.price < BigInt(d.stop) * 10000n
            ? `Below ${dollars(d.stop)}. Nobody pays.`
            : `Not below ${dollars(d.stop)}. Carry on.`,
    cap: () =>
      !P ? '' : did.cap ? `Too much. Cut to ${dollars(d.cap)} per MWh.` : `Under the farm’s ${dollars(d.cap)} limit.`,
    most: () =>
      !P
        ? ''
        : did.most
          ? `The farm made ${n0(Number(x.meter) / 1000)} MWh. Only ${n0(d.most)} count.`
          : `${n0(Number(x.meter) / 1000)} MWh is under the ${n0(d.most)} limit.`,
    promise: () =>
      S.made >= BigInt(d.promise.mwh) * 1000n
        ? `Promise kept: ${n0(Number(S.made) / 1000)} MWh this month.`
        : `${n0(Number(S.made) / 1000)} of the ${n0(d.promise.mwh)} MWh promised this month.`,
    storm: () => (did.storm ? 'Storm hour, and the judge agreed. Skip it.' : 'No storm claimed.'),
    dispute: () => {
      const i = S.bills.findIndex(b => b.disputed);
      return i >= 0
        ? `Bill ${i + 1} is in dispute. Waiting for the judge.`
        : S.paidBills < S.bills.length
          ? `Bill ${S.paidBills + 1} can still be disputed.`
          : 'No bill to dispute.';
    },
    missing: () => (did.missing ? `No price for ${d.missing} days. Skip the hour.` : 'The price arrived.'),
    exit: () =>
      S.leaver
        ? `${S.leaver === 1 ? 'You’re' : 'The farm is'} leaving. ${n0(S.endHour - S.nextHour)} hours left.`
        : 'Nobody is leaving.',
    margin: () => {
      const i = S.calledAt.findIndex(Boolean);
      return i < 0
        ? `Both sides are above ${dollars(d.margin.min)}.`
        : `${R.name(i)} must top up within ${d.margin.days} day${d.margin.days === 1 ? '' : 's'}.`;
    },
  };
  const hot = new Set([
    ...Object.keys(did),
    ...(S.calledAt.some(Boolean) ? ['margin'] : []),
    ...(S.bills.some(b => b.disputed) ? ['dispute'] : []),
    ...(S.leaver ? ['exit'] : []),
  ]);
  return {
    hot,
    html:
      CLAUSES.filter(c => c.id in d)
        .map(c => [c.id, x || ['size', 'margin'].includes(c.id) ? t[c.id]() : c.say(d[c.id])])
        .filter(([, s]) => s)
        .map(([id, s]) => `<li class="${hot.has(id) ? 'hit' : ''}">${esc(s)}</li>`)
        .join('') + (R.stuck ? '<li class="stuck">Waiting for a price. The deal has no rule for this.</li>' : ''),
  };
}
function draw() {
  const S = R.m.state,
    x = R.last,
    i = Math.min(HOURS - 1, S.nextHour - START),
    l = local(x ? x.hour - START : 0),
    gone = R.stuck || x?.skipped === 'missing',
    over = S.status === 'Over';
  $('when').textContent = x ? `${l.label}, ${say(l.hour)}` : 'November 1, midnight';
  $('grid').innerHTML = !x
    ? '<small>Press play to start the clock.</small>'
    : gone
      ? '<small>Market price</small><span class="big2">missing</span>'
      : `<small>Market price per MWh</small><span class="big2">${each(x.price ?? PRICE[x.hour - START])}</span><small style="margin-top:12px">The ${deal.size.fuel} farm made</small><span class="big2">${n0(Number(x.meter ?? 0n) / 1000)} <u>MWh</u></span>`;
  $('nodes').innerHTML = Array.from(
    { length: 7 },
    () => `<i class="${!x || gone ? 'no' : ''}">${!x ? '' : gone ? '?' : '✓'}</i>`,
  ).join('');
  $('link').textContent = !x
    ? 'Contracts can’t look anything up themselves. This is how the price gets in.'
    : gone
      ? 'Nobody found a price, so the network sends nothing.'
      : 'All seven match, so the network signs the price and hands it over. A week later, once corrections are done, it’s final.';
  const r = rules();
  $('rules').innerHTML = r.html;
  const top = Math.max(Number(BigInt(deal.margin.amount) * 20000n), ...S.held.map(Number)),
    low = (Number(BigInt(deal.margin.min) * 10000n) / top) * 100,
    y = x?.toBuyer ?? 0n,
    b = S.running;
  $('money').innerHTML =
    `<p class="owe">${!x ? 'Both sides have put in their collateral.' : over ? `Finished. ${R.paid >= 0n ? 'The farm paid you' : 'You paid the farm'} ${cash(R.paid < 0n ? -R.paid : R.paid)} in all.` : y === 0n ? 'Nothing owed this hour.' : y > 0n ? `This hour the farm owes you ${cash(y)}.` : `This hour you owe the farm ${cash(-y)}.`}</p>${over ? '' : `<small>This month’s bill so far: ${b === 0n ? 'even' : b > 0n ? `${cash(b)} to you` : `${cash(-b)} to the farm`}</small>`}` +
    S.held
      .map(
        (h, w) =>
          `<div class="hb"><span>${R.name(w)}</span><output>${cash(h)}</output><div style="--c:${w ? '#e0813a' : '#1763c6'};--w:${(Number(h) / top) * 100}%;--l:${low}%"><span></span><em></em></div></div>`,
      )
      .join('');
  const g = $('strip').getContext('2d'),
    W = 720,
    H = 70,
    n = Math.ceil((deal.size.months * 720) / 24),
    big = Math.max(1, ...scan.days.map(v => Math.abs(v || 0)));
  g.clearRect(0, 0, W, H);
  for (let k = 0; k < n; k++) {
    const done = k < R.days.length,
      v = (done ? R.days[k] : scan.days[k]) || 0,
      t = Math.sign(v) * Math.sqrt(Math.abs(v) / big) * 32;
    g.globalAlpha = done ? 1 : 0.22;
    g.fillStyle = v > 0 ? '#1763c6' : '#e0813a';
    g.fillRect((k * W) / n, 35 - Math.max(t, 0), Math.max(1, W / n - 0.5), Math.abs(t));
  }
  g.globalAlpha = 1;
  g.fillStyle = '#0d2440';
  g.fillRect(0, 34.5, W, 1);
  if (x) g.fillRect(Math.min(W - 2, (((x.hour - START) / 24) * W) / n), 0, 2, H);
  const live = $('live');
  for (const e of live.children) e.classList.toggle('lit', r.hot.has(e.dataset.l));
  if (!timer && x) {
    const e = [...live.children].find(
      e => e.classList.contains('lit') && e.offsetTop > live.children[live.children.length >> 2].offsetTop,
    );
    if (e) live.scrollTop = e.offsetTop - live.offsetTop - 120;
  }
  $('play').textContent = timer ? 'Pause' : over ? 'Play it again' : 'Play the year';
  for (const id of ['hour', 'month']) $(id).disabled = over || !!timer || !!R.asking || R.stuck;
  $('play').disabled = !!R.asking || R.stuck;
  $('pipe').classList.toggle('on', !!timer);
  $('jump').innerHTML =
    'Jump to when ' +
    Object.entries(MOMENT)
      .filter(([k]) => scan.first[k])
      .map(([k, t]) => `<button data-j="${scan.first[k]}">${t}</button>`)
      .join('');
  $('trouble').innerHTML =
    R.asking !== null
      ? `Your bill of ${cash(S.bills[R.asking].toBuyer < 0n ? -S.bills[R.asking].toBuyer : S.bills[R.asking].toBuyer)} is with the judge. <button class="ask" data-t="half">The judge cuts it in half</button><button class="ask" data-t="stand">The judge lets it stand</button>`
      : R.stuck
        ? '<button class="ask" data-t="found">CAISO publishes the price after all</button>'
        : over
          ? ''
          : `Make trouble: <button data-t="storm">A storm stops the farm for 10 days</button><button data-t="hole">Prices go missing for a day</button><button data-t="dispute">You dispute the last bill</button><button data-t="broke">The farm runs out of money</button><button data-t="leave">You want out</button>`;
  $('runLog').innerHTML = R.log
    .slice(0, 7)
    .map(([h, t, bad]) => {
      const q = local(Math.min(HOURS - 1, Math.max(0, h - START - 1)));
      return `<li><span>${q.label}, ${say(q.hour)}</span><span class="${bad ? 'no' : ''}">${esc(t)}</span></li>`;
    })
    .join('');
}
const stop = () => {
  clearInterval(timer);
  timer = null;
};
function restart() {
  stop();
  R = world(deal);
  draw();
}
function play() {
  if (timer) {
    stop();
    return draw();
  }
  if (R.m.state.status === 'Over') restart();
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) {
    while (R.step());
    return draw();
  }
  timer = setInterval(() => {
    for (let i = 0; i < 12; i++)
      if (!R.step()) {
        stop();
        break;
      }
    draw();
  }, 60);
  draw();
}
$('play').onclick = play;
$('again').onclick = restart;
$('hour').onclick = () => {
  R.step();
  draw();
};
$('month').onclick = () => {
  const n = R.m.state.bills.length;
  while (R.step() && R.m.state.bills.length === n);
  draw();
};
$('jump').onclick = e => {
  const b = e.target.closest('[data-j]');
  if (!b) return;
  stop();
  R = world(deal);
  while (R.m.state.nextHour <= +b.dataset.j && R.step());
  draw();
};
$('trouble').onclick = e => {
  const k = e.target.closest('[data-t]')?.dataset.t;
  if (!k) return;
  const S = R.m.state,
    d = deal,
    at = S.nextHour,
    no = (id, t) => R.note(`${t} Switch on “${byId[id].law}” above to see the difference.`, true);
  if (k === 'storm') {
    R.storm.splice(0, 2, at, at + 240);
    if (!d.storm) no('storm', 'A storm stops the farm for ten days, and the deal doesn’t excuse it.');
    else {
      const r = R.m.claimStorm(1, at, at + 240);
      R.m.answerStorm('judge', true);
      R.note(
        r.ok
          ? 'A storm stops the farm. It asks to be excused for ten days, and the judge agrees.'
          : 'The farm is already excused.',
      );
    }
  }
  if (k === 'hole') {
    R.hole.splice(0, 2, at, at + 24);
    R.note(
      d.missing
        ? `Prices stop for a day. The contract waits ${d.missing} days for each one, then moves on.`
        : 'Prices stop for a day.',
      !d.missing,
    );
  }
  if (k === 'found') {
    R.hole.splice(0, 2, 0, 0);
    R.stuck = false;
    R.note('The missing prices arrive, and the contract picks up where it stopped.');
  }
  if (k === 'dispute') {
    if (!d.dispute) no('dispute', 'This deal has no way to argue about a bill.');
    else {
      const r = R.m.dispute(0);
      if (r.ok) {
        R.asking = S.bills.length - 1;
        R.note(`You dispute bill ${S.bills.length}. The money stays put until the judge answers.`);
      } else
        R.note(
          r.why === 'nothing to dispute'
            ? `No open bill right now. Go to the next bill, then dispute it within ${d.dispute} days.`
            : `Refused: ${r.why}.`,
          true,
        );
    }
  }
  if (k === 'half' || k === 'stand') {
    const i = R.asking,
      b = S.bills[i].toBuyer;
    R.m.rule('judge', i, k === 'half' ? b / 2n : b);
    R.asking = null;
    R.note(
      k === 'half'
        ? `The judge cuts bill ${i + 1} to ${cash((b < 0n ? -b : b) / 2n)}.`
        : `The judge lets bill ${i + 1} stand.`,
    );
    R.tidy();
  }
  if (k === 'broke') {
    R.broke = true;
    R.note('The farm has no more money to add. If it needs to top up, it can’t.', true);
  }
  if (k === 'leave') {
    if (!d.exit) no('exit', 'Nobody can leave this deal early.');
    else {
      const r = R.m.leave(0);
      R.note(
        r.ok
          ? `You give ${d.exit.days} days’ notice. The ${dollars(d.exit.fee)} fee goes on the last bill.`
          : `Refused: ${r.why}.`,
        !r.ok,
      );
    }
  }
  draw();
};

/* ---- the chat */
const said = ['100 12 40 4000000 3 2000000'];
let asked = '',
  busy = false,
  draft = '';
const bubble = (cls, html) => {
    const e = document.createElement('div');
    e.className = cls;
    e.innerHTML = html;
    $('talk').append(e);
    $('talk').scrollTop = 1e9;
    return e;
  },
  chips = l =>
    `<div class="fx">${l.map(([t, k, v]) => `<button type="button" data-${k}="${esc(v)}">${esc(t)}</button>`).join('')}</div>`;
function present(text, lead) {
  const r = parse(text),
    bad = r.issues.find(i => i.level === 'error'),
    q = r.issues.find(i => i.level === 'question'),
    made = invented(text, said.join(' '));
  asked = '';
  if (r.ok) {
    const old = restate(deal);
    draft = '';
    setDeal(r.deal);
    const fresh = CLAUSES.filter(c => c.id in deal && !old.includes(c.say(deal[c.id]))).map(c => c.say(deal[c.id]));
    bubble(
      'ai ok',
      `${esc(lead || 'It’s in the contract.')}${fresh.length ? `<q>${esc(fresh.join(' '))}</q>` : ''}${made.length ? `<small>You didn’t say ${made.map(n0).join(' or ')}. Check it’s what you meant.</small>` : ''}${chips(
        [
          ['Read the terms', 'go', '#terms'],
          ['Watch it run', 'go', '#run'],
          ['See the code', 'go', '#live'],
        ],
      )}`,
    );
  } else if (bad) bubble('ai er', `The checker won’t accept that yet: ${esc(bad.text)} Try saying it another way.`);
  else {
    draft = text;
    asked = q.text;
    bubble(
      'ai',
      `${lead ? esc(lead) + ' ' : ''}<b>${esc(q.text)}</b>${chips(q.fixes.map(f => [f.label, 'fix', f.append]))}`,
    );
  }
}
async function send(text) {
  text = own ? unwrap(text) : text.trim();
  if (!text || busy) return;
  busy = true;
  $('ask').querySelector('button').disabled = true;
  bubble('me', esc(text));
  said.push(text);
  $('msg').value = '';
  grow();
  const exact = parse(text);
  if (exact.deal && Object.keys(exact.deal).length && !exact.issues.some(i => i.level === 'error'))
    present(exact.ok || 'size' in exact.deal ? text : restate({ ...deal, ...exact.deal }));
  else {
    const wait = bubble('ai dots', '<i></i><i></i><i></i>');
    let a;
    try {
      const r = await fetch('/api/aiai', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ about: 'energy', message: text, deal: draft || restate(deal), asked }),
      });
      a = await r.json();
      if (!r.ok && !a.error) a = { error: 'Something went wrong.' };
    } catch {
      a = { error: 'I can’t reach the AI right now.' };
    }
    wait.remove();
    if (a.error) bubble('ai er', `${esc(a.error)} The switches beside this chat still work.`);
    else if (a.deal && a.deal !== restate(deal).replace(/’/g, "'") && a.deal !== restate(deal))
      present(a.deal, a.reply);
    else bubble('ai', esc(a.reply || 'That’s already in the deal.'));
  }
  busy = false;
  $('ask').querySelector('button').disabled = false;
}
const grow = () => {
  const m = $('msg');
  m.style.height = 'auto';
  m.style.height = m.scrollHeight + 4 + 'px';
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
  if (D.say) send(D.say);
  else if (D.go) document.querySelector(D.go).scrollIntoView();
  else if (D.fix) {
    bubble('me', esc(b.textContent));
    said.push(b.textContent, D.fix);
    present(draft + D.fix);
  }
};
let own = null;
setup({
  box: $('own'),
  system: ENERGY,
  state: () => ({ message: $('msg').value.trim() || said.at(-1) || '', deal: restate(deal) }),
  onOpen(name, copied) {
    own = name || 'your AI';
    bubble(
      'ai',
      `${name ? `${name} is open in a new tab. ${copied ? 'If its box is empty, paste. The prompt is already copied.' : ''}` : copied ? 'Copied. Paste it into any AI you like.' : 'Your browser didn’t let me copy that. Try one of the other buttons.'} When it gives you the finished deal, <b>paste it here</b> and I’ll put it in the contract.`,
    );
    $('msg').value = '';
    $('msg').placeholder = 'Paste the finished deal here';
  },
});
bubble(
  'ai',
  `Hi, I’m aiAI. I’ve started you off with a simple deal: 100 MW of wind for a year at $40. Tell me what to change, and I’ll rewrite the contract.${chips(['keep my price between 30 and 50 bucks', 'the farm has to make 60,000 mwh a month or pay me 20 bucks for every one it’s short, max 1 million', 'what if there’s a storm?', 'solar instead, for 6 months'].map(p => [p, 'say', p]))}`,
);
setDeal(deal);
