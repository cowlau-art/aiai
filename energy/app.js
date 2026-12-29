import { agree, auction, certificates, chainlinkFeed, clock, feed, findPrice, flex, sums, swap } from './model.js';
import { HOURS, MONTHS, START, capture, load, local, say, year } from './year.js';

const $ = id => document.getElementById(id),
  D = 1_000_000n,
  big = x => BigInt(Math.round(x * 1e6));
const usd = (x, d = 0) =>
  (x < 0 ? '−$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const cash = b => usd(Number(b) / 1e6),
  pct = x => Math.round(x * 100) + '%',
  short = x =>
    (x < 0 ? '−$' : '$') +
    (Math.abs(x) >= 1e6 ? (Math.abs(x) / 1e6).toFixed(1) + 'M' : Math.round(Math.abs(x) / 1e3) + 'K');
const press = (group, on) => {
  for (const b of group.children) b.setAttribute('aria-pressed', b === on);
};
const both = (f, s, h, v) => {
  f.report(0, s, h, v);
  f.report(1, s, h, v);
};

const data = load(await (await fetch(new URL('caiso.json', import.meta.url))).json());

/* The year */
let Y;
const RAMP = [
  [26, 53, 86],
  [63, 127, 134],
  [189, 235, 214],
  [255, 229, 82],
];
const color = v => {
  const x = Math.min(2.999, v * 3),
    i = Math.floor(x),
    f = x - i;
  return RAMP[i].map((c, k) => c + (RAMP[i + 1][k] - c) * f);
};
const cell = new Map();
for (let i = 0; i < HOURS; i++) {
  const l = local(i);
  cell.set(l.day * 24 + l.hour, i);
}
$('mon').style.gridTemplateColumns = [30, 31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31].map(n => n + 'fr').join(' ');
$('mon').innerHTML = MONTHS.map(m => `<span>${m}</span>`).join('');

function drawYear() {
  const v = id => +$(id).value,
    tr = v('trigger'),
    off = tr >= 210;
  Y = year(data, {
    solar: v('solar') / 100,
    wind: v('wind') / 100,
    battery: v('battery'),
    solarPrice: v('solarPrice'),
    windPrice: v('windPrice'),
    zone: document.querySelector('[name=zone]:checked').value,
    flexMw: off ? 0 : 20,
    trigger: off ? Infinity : tr,
  });
  $('oSolar').value = v('solar') + '%';
  $('oWind').value = v('wind') + '%';
  $('oBat').value = v('battery') + ' MW';
  $('oSp').value = usd(v('solarPrice'));
  $('oWp').value = usd(v('windPrice'));
  $('oTr').value = off ? 'off' : usd(tr);
  $('yearly').textContent = pct(Y.yearly);
  $('hourly').textContent = pct(Y.hourly);
  const g = $('heat').getContext('2d'),
    im = g.createImageData(365, 24);
  for (let d = 0; d < 365; d++)
    for (let h = 0; h < 24; h++) {
      const i = cell.get(d * 24 + h),
        c = color(i === undefined ? 0 : Y.clean[i]),
        p = (h * 365 + d) * 4;
      im.data.set([...c, 255], p);
    }
  g.putImageData(im, 0, 0);
  const night = [],
    noon = [];
  for (let i = 0; i < HOURS; i++) {
    const h = local(i).hour;
    if (h < 5) night.push(Y.clean[i]);
    if (h > 10 && h < 15) noon.push(Y.clean[i]);
  }
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  $('insight').innerHTML =
    Y.yearly < 0.01
      ? 'You haven’t bought any clean power yet. Move a slider.'
      : Y.yearly >= 0.995
        ? `You could tell people you’re <b>100% clean</b>, because you bought as much as you used. But ${pct(1 - Y.hourly)} of the power you ran on came when your farms couldn’t cover it. Between midnight and 5 am you’re ${pct(avg(night))} covered. Around noon it’s ${pct(avg(noon))}.`
        : `Your farms make ${pct(Y.yearly)} of what you use, and cover ${pct(Y.hourly)} of it at the moment you use it. Between midnight and 5 am you’re ${pct(avg(night))} covered. Around noon it’s ${pct(avg(noon))}.`;
  for (const b of document.querySelectorAll('[data-mix]'))
    b.setAttribute('aria-pressed', b.dataset.mix === [v('solar'), v('wind'), v('battery')].join());
  drawBill(off);
}
function drawBill(off) {
  const sd = k => {
      const a = Y.months.map(m => m[k]),
        m = a.reduce((x, y) => x + y, 0) / 12;
      return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / 12);
    },
    swing = k => {
      const a = Y.months.map(m => m[k]);
      return Math.max(...a) - Math.min(...a);
    };
  $('nums').innerHTML =
    `<p><b>${usd(Y.perMwh, 2)}</b>per MWh with your contracts. Without them, ${usd(Y.openPerMwh, 2)}.</p><p><b>${short(swing('net'))}</b>between your cheapest and dearest month. Without them, ${short(swing('open'))}.</p><p><b>${short(Y.net)}</b>for the year. Without them, ${short(Y.open)}.</p>`;
  const W = 720,
    H = 230,
    top = Math.max(1, ...Y.months.flatMap(m => [m.open, m.net])),
    low = Math.min(0, ...Y.months.map(m => m.net)),
    y = v => 14 + ((top - v) / (top - low)) * (H - 44),
    w = W / 12;
  const bar = (x, v, c) =>
    `<rect x="${x}" y="${Math.min(y(v), y(0))}" width="22" height="${Math.max(1, Math.abs(y(v) - y(0)))}" rx="3" fill="${c}"/>`;
  $('bars').innerHTML =
    `<svg class="c" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly power bill, with and without contracts">${Y.months.map((m, i) => `<g><title>${MONTHS[i]}: ${short(m.open)} at the market price, ${short(m.net)} with contracts</title>${bar(i * w + 6, m.open, '#b89c12')}${bar(i * w + 31, m.net, '#0d2440')}<text x="${i * w + 30}" y="${H - 6}" text-anchor="middle">${MONTHS[i]}</text></g>`).join('')}</svg>`;
  const zone = document.querySelector('[name=zone]:checked').value,
    cs = capture(data.price.SP15, data.solarSP15),
    cw = capture(data.price[zone], data['wind' + zone]);
  $('billnote').innerHTML =
    `<b>Why fixed prices matter.</b> The average price was ${usd(Y.openPerMwh, 2)}, but solar power sold for only ${usd(cs, 2)} on average. Everyone’s solar shows up at noon, when it’s worth the least. Wind sold for ${usd(cw, 2)}. Sign above those numbers and the contract costs you money over the year. What you get back is a steadier bill.` +
    (off
      ? ' Drag “Use less” down to have the data center drop 20 MW in expensive hours.'
      : ` Dropping 20 MW whenever the price passed your limit took ${Y.flexHours} hours and saved ${short(Y.saved)}. Prices are set the day before, so you’d know which hours in advance.`) +
    (+$('battery').value ? ' The battery’s own cost isn’t included.' : '');
}
for (const id of ['solar', 'wind', 'battery', 'solarPrice', 'windPrice', 'trigger']) $(id).oninput = drawYear;
for (const r of document.getElementsByName('zone')) r.onchange = drawYear;
for (const b of document.querySelectorAll('[data-mix]'))
  b.onclick = () => {
    [$('solar').value, $('wind').value, $('battery').value] = b.dataset.mix.split(',');
    drawYear();
  };
$('heat').onpointermove = e => {
  const r = e.target.getBoundingClientRect(),
    d = Math.min(364, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * 365))),
    h = Math.min(23, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * 24))),
    i = cell.get(d * 24 + h);
  if (i !== undefined)
    $('tip').value = `${local(i).label}, ${say(h)}: ${pct(Y.clean[i])} covered, ${usd(data.price.SP15[i], 2)}`;
};
drawYear();

/* Trade */
const find = (label, hour) => {
  for (let i = 0; i < HOURS; i++) {
    const l = local(i);
    if (l.label === label && l.hour === hour) return i;
  }
};
const CASES = [
  {
    name: 'Hot evening',
    at: find('Oct 5', 18),
    sell: [
      ['Wind farm', 5, 90],
      ['Hydro dam', 35, 60],
      ['Battery', 95, 50],
      ['Gas plant', 140, 80],
      ['Old gas plant', 215, 70],
    ],
    buy: [
      ['City utility', 300, 130],
      ['Hospital group', 260, 40],
      ['Steel mill', 110, 50],
    ],
  },
  {
    name: 'Spring noon',
    at: find('Apr 22', 12),
    sell: [
      ['Solar farm', 0, 220],
      ['Wind farm', 5, 60],
      ['Hydro dam', 20, 60],
      ['Gas plant', 45, 80],
    ],
    buy: [
      ['City utility', 80, 70],
      ['Battery', 12, 50],
      ['Water pumps', 8, 40],
    ],
  },
];
let T = CASES[0],
  A,
  ended;
const names = { you: 'You, the data center' };
function newAuction() {
  const hour = START + T.at,
    clk = clock(hour - 2),
    fd = feed(clk);
  ended = false;
  A = { clk, fd, hour, m: auction(clk, fd, hour, 25n * D), msg: '' };
  A.m.order('you', true, BigInt($('bid').value) * D, 100n);
  for (const [n, p, q] of T.buy) A.m.order(n, true, BigInt(p) * D, BigInt(q));
  for (const [n, p, q] of T.sell) A.m.order(n, false, BigInt(p) * D, BigInt(q));
  clk.t = hour * 3600;
  drawTrade();
}
function drawTrade() {
  $('oBid').value = usd(+$('bid').value);
  const S = A.m.state,
    p = findPrice(S.orders),
    P = Number(p / D),
    step = (os, sign) => {
      let q = 0;
      return [...os]
        .sort((a, b) => sign * Number(a.limit - b.limit))
        .map(o => {
          const s = { o, q0: q, q1: (q += Number(o.mwh)), p: Number(o.limit / D) };
          return s;
        });
    };
  const sell = step(
      S.orders.filter(o => !o.buy),
      1,
    ),
    buy = step(
      S.orders.filter(o => o.buy),
      -1,
    ),
    W = 640,
    H = 330,
    mx = Math.max(sell.at(-1).q1, buy.at(-1).q1),
    my = Math.max(...S.orders.map(o => Number(o.limit / D))) * 1.08,
    x = q => 44 + (q / mx) * (W - 54),
    y = v => H - 26 - (v / my) * (H - 44);
  const path = s => s.map((z, i) => `${i ? 'L' : 'M'}${x(z.q0)} ${y(z.p)}L${x(z.q1)} ${y(z.p)}`).join(''),
    sm = sums(S.orders, p),
    V = Number(sm.demand < sm.supply ? sm.demand : sm.supply);
  $('curve').innerHTML =
    `<svg class="c" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sellers and buyers meet at ${usd(P)}"><line x1="44" x2="${W - 10}" y1="${y(0)}" y2="${y(0)}" stroke="#9fb3c8"/>${[0, 0.5, 1].map(f => `<text x="38" y="${y((f * my) / 1.08) + 4}" text-anchor="end">${usd((f * my) / 1.08)}</text>`).join('')}<text x="${W - 10}" y="${H - 6}" text-anchor="end">MWh</text>
    <path d="${path(sell)}" fill="none" stroke="#e0813a" stroke-width="5"/><path d="${path(buy)}" fill="none" stroke="#1763c6" stroke-width="5"/>
    ${sell.map(z => `<text x="${(x(z.q0) + x(z.q1)) / 2}" y="${y(z.p) + 34 < y(0) ? y(z.p) + 21 : y(0) + 19}" text-anchor="middle">${z.o.who}</text>`).join('')}
    ${buy
      .filter(z => z.o.who === 'you')
      .map(
        z =>
          `<path d="M${x(z.q0)} ${y(z.p)}L${x(z.q1)} ${y(z.p)}" stroke="#0d2440" stroke-width="9"/><text x="${(x(z.q0) + x(z.q1)) / 2}" y="${y(z.p) - 12}" text-anchor="middle" style="font-weight:700">You</text>`,
      )
      .join('')}
    ${S.cleared ? `<line x1="44" x2="${x(V)}" y1="${y(P)}" y2="${y(P)}" stroke="#0d2440" stroke-width="2" stroke-dasharray="6 5"/><circle cx="${x(V)}" cy="${y(P)}" r="8" fill="#ffe552" stroke="#0d2440" stroke-width="3"/>` : ''}</svg>`;
  const me = S.orders[0],
    real = data.price.SP15[T.at];
  $('tradeSay').innerHTML =
    A.msg ||
    `<p>${local(T.at).label}, ${say(local(T.at).hour)}. The real market price that hour was <b>${usd(real, 2)}</b>. These bids are made up.</p><p>Sorting every order is expensive on a blockchain, so the contract doesn’t find the price. You hand it one, and it checks.</p>`;
  $('tradeBtns').innerHTML = !S.cleared
    ? `<button data-p="${P}">Hand in ${usd(P)}</button><button class="q" data-p="${Math.max(0, P - 10)}">Try ${usd(Math.max(0, P - 10))}, to pay less</button><button class="q" data-p="${P + 10}">Try ${usd(P + 10)}, to earn more</button>`
    : !S.settled
      ? '<button data-run="1">Run the hour</button><button class="q" data-run=".5">Run it, but the biggest seller breaks down halfway</button>'
      : '<button data-new="1">Start again</button>';
  $('tradeLed').innerHTML = S.cleared
    ? `<table><thead><tr><th>Who</th><th class="r">Their limit</th><th class="r">Traded</th><th class="r">${S.settled ? 'Delivered' : ''}</th><th class="r">${S.settled ? 'Ends up with' : 'Price'}</th></tr></thead><tbody>${S.orders
        .map(o => {
          const paid = o.buy ? o.limit * o.mwh : 25n * D * o.mwh,
            net = (S.credit[o.who] || 0n) - paid;
          return `<tr class="${o.who === 'you' ? 'me' : ''}"><td>${names[o.who] || o.who}</td><td class="r">${o.buy ? 'up to' : 'from'} ${cash(o.limit)}</td><td class="r">${o.buy ? 'bought' : 'sold'} ${o.filled}</td><td class="r">${S.settled && !o.buy && o.filled ? Number(o.delivered) / 1000 : ''}</td><td class="r">${S.settled ? (net > 0n ? '+' : '') + cash(net) : o.filled ? cash(S.price) : 'no trade'}</td></tr>`;
        })
        .join('')}</tbody></table>`
    : '';
}
$('tradeBtns').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  const S = A.m.state;
  if (b.dataset.new) return newAuction();
  if (b.dataset.p) {
    const p = +b.dataset.p,
      r = A.m.clear(BigInt(p) * D),
      me = S.orders[0];
    A.msg = r.ok
      ? `<p>Accepted. ${r.volume} MWh trades at <b>${usd(p)}</b>.</p><p>${me.filled ? `You were ready to pay ${cash(me.limit)}. You pay ${usd(p)}, and so does everyone else. The contract hands back the rest.` : 'Your limit was too low, so you get no power this hour and all your money back.'}</p>`
      : r.why === 'price too low'
        ? `<p class="bad">Refused: price too low.</p><p>At ${usd(p)}, someone willing to pay more would go without. The contract added up both sides and caught it.</p>`
        : `<p class="bad">Refused: price too high.</p><p>A lower price would still work, so ${usd(p)} would overcharge the buyers.</p>`;
  } else {
    const f = +b.dataset.run,
      top = S.orders.filter(o => !o.buy).reduce((a, o) => (o.filled > a.filled ? o : a));
    A.clk.t += 7200;
    for (const o of S.orders)
      if (!o.buy) both(A.fd, o.who, A.hour, BigInt(Math.round(Number(o.filled) * 1000 * (o === top ? f : 1))));
    const r = A.m.settle();
    A.msg =
      f === 1
        ? '<p>Every seller’s meter shows what it promised, so everyone is paid in full.</p>'
        : `<p class="bad">${top.who} delivered half.</p><p>It’s paid for that half. It loses the price and a $25 bond on every missing MWh. The buyers split <b>${cash(r.pot)}</b>, and nobody had to sue.</p>`;
  }
  drawTrade();
};
$('hours').innerHTML = CASES.map((c, i) => `<button data-i="${i}">${c.name}</button>`).join('');
$('hours').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  T = CASES[b.dataset.i];
  press($('hours'), b);
  $('bid').max = b.dataset.i === '0' ? 300 : 100;
  $('bid').value = b.dataset.i === '0' ? 160 : 40;
  newAuction();
};
$('bid').oninput = newAuction;
press($('hours'), $('hours').children[0]);
newAuction();

/* Hedge */
const WEEKS = [
    { name: 'October heat wave', from: find('Oct 4', 0) },
    { name: 'Spring glut', from: find('Apr 20', 0) },
    { name: 'December', from: find('Dec 8', 0) },
  ],
  N = 168;
let K = WEEKS[0],
  Z,
  timer;
const kwh = i => Math.round(data.windSP15[i] * 876000 * 1000);
function newSwap() {
  clearInterval(timer);
  timer = null;
  const strike = +$('strike').value,
    margin = +$('margin').value * 1000,
    first = START + K.from,
    clk = clock(first - 1),
    fd = feed(clk);
  $('oStrike').value = usd(strike);
  $('oMargin').value = short(margin);
  const m = swap(clk, fd, {
    strike: BigInt(strike) * D,
    firstHour: first,
    hourCount: N,
    margin: BigInt(margin) * D,
    minimum: BigInt(margin / 2) * D,
    cure: 6 * 3600,
    skipNegative: false,
    priceSeries: 'price',
    meterSeries: 'wind',
  });
  m.join(0);
  m.join(1);
  clk.t = first * 3600;
  Z = { clk, fd, m, first, log: [], put: [0n, 0n], total: 0n, start: margin };
  drawSwap();
}
const SIDE = ['You', 'The wind farm'];
function stepSwap() {
  const S = Z.m.state;
  if (S.status !== 'Live') return false;
  const h = S.nextHour,
    i = h - START,
    l = local(i),
    stamp = `${l.label}, ${say(l.hour)}`;
  Z.clk.t = (h + 1) * 3600;
  both(Z.fd, 'price', h, big(data.price.SP15[i]));
  both(Z.fd, 'wind', h, BigInt(kwh(i)));
  const was = [...S.calledAt],
    r = Z.m.settle();
  Z.total += r.toBuyer;
  Z.last = r;
  for (const w of [0, 1])
    if (S.calledAt[w] && !was[w])
      Z.log.unshift([
        stamp,
        `Margin call. ${SIDE[w]} ${w ? 'has' : 'have'} ${cash(S.held[w])} left and must top up within 6 hours.`,
        1,
      ]);
  if (S.status === 'Live')
    for (const w of [0, 1])
      if (S.calledAt[w]) {
        if ($('cure').checked) {
          const add = Z.m.terms.margin - S.held[w];
          Z.m.topUp(w, add);
          Z.put[w] += add;
          Z.log.unshift([stamp, `${SIDE[w]} ${w ? 'puts' : 'put'} in ${cash(add)}. The deal goes on.`]);
        } else if (Z.clk.t >= S.calledAt[w] + 6 * 3600) {
          const x = Z.m.terminate(1 - w);
          Z.log.unshift([
            stamp,
            `Nobody answered. ${SIDE[1 - w]} ${1 - w ? 'ends' : 'end'} the deal and ${1 - w ? 'takes' : 'take'} ${cash(x.fee)} of what’s left.`,
            1,
          ]);
        }
      }
  if (S.shortfall)
    Z.log.unshift([
      stamp,
      `The collateral ran out. The contract ends the deal, and ${cash(S.shortfall)} goes unpaid.`,
      1,
    ]);
  if (S.status === 'Done') Z.log.unshift([stamp, 'The week is over. Both sides can take their money out.']);
  return S.status === 'Live';
}
function drawSwap() {
  const S = Z.m.state,
    n = S.nextHour - Z.first,
    P = data.price.SP15.slice(K.from, K.from + N),
    k = +$('strike').value,
    W = 640,
    H = 230,
    hi = Math.max(k, ...P) * 1.05 + 5,
    lo = Math.min(0, ...P),
    x = i => 40 + (i / N) * (W - 46),
    y = v => 10 + ((hi - v) / (hi - lo)) * (H - 34);
  let area = '';
  for (let i = 0; i < n; i++)
    area += `<rect x="${x(i)}" y="${Math.min(y(P[i]), y(k))}" width="${(W - 46) / N + 0.3}" height="${Math.abs(y(P[i]) - y(k))}" fill="${P[i] > k ? '#7cc9a5' : '#ffc08f'}"/>`;
  $('swChart').innerHTML =
    `<svg class="c" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hourly price against your fixed price">${area}<path d="${P.map((v, i) => `${i ? 'L' : 'M'}${x(i + 0.5).toFixed(1)} ${y(v).toFixed(1)}`).join('')}" fill="none" stroke="#0d2440" stroke-width="2"/><line x1="40" x2="${W - 6}" y1="${y(k)}" y2="${y(k)}" stroke="#1763c6" stroke-width="3"/><text x="34" y="${y(k) + 4}" text-anchor="end" style="font-weight:700;fill:#1763c6">${usd(k)}</text>${Math.abs(y(hi - 5) - y(k)) > 22 ? `<text x="34" y="${y(Math.max(...P)) + 4}" text-anchor="end">${usd(Math.max(...P))}</text>` : ''}${Array.from({ length: 7 }, (_, d) => `<text x="${x(d * 24 + 12)}" y="${H - 4}" text-anchor="middle">${local(K.from + d * 24 + 12).label}</text>`).join('')}${n ? `<line x1="${x(n)}" x2="${x(n)}" y1="8" y2="${H - 24}" stroke="#c8321f" stroke-width="2"/>` : ''}</svg>`;
  const l = local(Math.min(HOURS - 1, K.from + Math.max(0, n - 1)));
  $('swHour').textContent = n ? `${l.label}, ${say(l.hour)}` : 'Ready';
  $('swNow').textContent = Z.last
    ? `${usd(Number(Z.last.price) / 1e6, 2)} × ${Math.round(Number(Z.last.kwh) / 1000)} MWh`
    : '';
  const max = Math.max(Z.start * 2, ...S.held.map(h => Number(h) / 1e6)),
    min = Number(Z.m.terms.minimum) / 1e6;
  $('swHeld').innerHTML = S.held
    .map(
      (h, w) =>
        `<div class="hb"><span>${SIDE[w]}</span><div style="--c:${w ? '#e0813a' : '#1763c6'};--w:${(Number(h) / 1e6 / max) * 100}%;--l:${(min / max) * 100}%"><span></span><em></em></div><output>${cash(h)}</output></div>`,
    )
    .join('');
  const t = Z.total,
    end = S.status !== 'Live';
  $('swSay').innerHTML = !n
    ? '<p>Nobody has settled an hour yet. The red marks show the minimum collateral.</p>'
    : `<p>${t === 0n ? 'You’re even.' : `So far ${t > 0n ? 'the farm has paid you' : 'you’ve paid the farm'} <b>${cash(t > 0n ? t : -t)}</b>.`}</p>${end ? `<p>${S.status === 'Done' ? 'The deal ran to the end.' : S.shortfall ? 'One bad hour was bigger than the collateral behind it. That gap is the risk you’re left with.' : 'The deal ended early. You’re back to paying the market price.'}</p>` : ''}`;
  $('swLog').innerHTML = Z.log
    .slice(0, 6)
    .map(([a, b, no]) => `<li><span>${a}</span><span class="${no ? 'no' : ''}">${b}</span></li>`)
    .join('');
  $('swPlay').textContent = timer ? 'Pause' : end ? 'Start again' : 'Play the week';
  $('swStep').disabled = end || !!timer;
}
$('swPlay').onclick = () => {
  if (timer) {
    clearInterval(timer);
    timer = null;
    return drawSwap();
  }
  if (Z.m.state.status !== 'Live') return newSwap();
  const quick = matchMedia('(prefers-reduced-motion:reduce)').matches;
  if (quick) {
    while (stepSwap());
    return drawSwap();
  }
  timer = setInterval(() => {
    if (!stepSwap()) {
      clearInterval(timer);
      timer = null;
    }
    drawSwap();
  }, 60);
  drawSwap();
};
$('swStep').onclick = () => {
  stepSwap();
  drawSwap();
};
$('weeks').innerHTML = WEEKS.map((w, i) => `<button data-i="${i}">${w.name}</button>`).join('');
$('weeks').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  K = WEEKS[b.dataset.i];
  press($('weeks'), b);
  newSwap();
};
for (const id of ['strike', 'margin', 'cure']) $(id).oninput = newSwap;
press($('weeks'), $('weeks').children[0]);
newSwap();

/* Match: one real June day of solar, sized to make as much as the data center uses that day */
const day = find('Jun 15', 0),
  sun = data.solarSP15.slice(day, day + 24),
  tot = sun.reduce((a, b) => a + b, 0),
  made = sun.map(s => BigInt(Math.round((s / tot) * 2400) * 1000));
let C;
function newCert() {
  const clk = clock(START + day + 25),
    fd = feed(clk),
    m = certificates(fd);
  m.addPlant('registrar', 'you', 'sun');
  m.addUser('registrar', 'you', 'site');
  for (let h = 0; h < 24; h++) {
    both(fd, 'sun', START + day + h, made[h]);
    both(fd, 'site', START + day + h, 100000n);
    m.issue(0, START + day + h);
  }
  C = {
    m,
    msg: '<p>It’s June 15. Your solar farm made exactly as much as the data center used that day. On paper, that’s <b>100% clean</b>.</p>',
  };
  drawCert();
}
const H0 = h => START + day + h;
function drawCert() {
  const W = 640,
    H = 330,
    top = Math.max(...made.map(Number), 100000),
    w = (W - 20) / 24,
    y = v => H - 28 - (v / top) * (H - 50),
    b = C.m;
  $('day').innerHTML =
    `<svg class="c" viewBox="0 0 ${W} ${H}" role="img" aria-label="Power used and certificates held for each hour of the day">${made
      .map((_, h) => {
        const x = 10 + h * w,
          have = Number(b.balance(H0(h), 'you')),
          hit = Number(b.matched('you', H0(h)));
        return `<g><title>${say(h)}: ${hit / 1000} of 100 MWh covered, ${have / 1000} MWh of certificates held</title><rect x="${x + 1}" y="${y(100000)}" width="${w - 2}" height="${y(0) - y(100000)}" fill="#d5e1ee"/><rect x="${x + 1}" y="${y(hit)}" width="${w - 2}" height="${y(0) - y(hit)}" fill="#1763c6"/><rect x="${x + 1}" y="${y(hit + have)}" width="${w - 2}" height="${y(hit) - y(hit + have)}" fill="#ffc08f"/>${h % 6 === 0 ? `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${say(h)}</text>` : ''}</g>`;
      })
      .join('')}</svg>`;
  const s = Number(b.score('you', H0(0), 24).value) / 100;
  $('certSay').innerHTML = C.msg + `<p>Matched hour by hour: <b>${s.toFixed(0)}%</b></p>`;
}
const CERT = {
  mid: [
    'Cover midnight with noon’s certificates',
    () => {
      const r = C.m.use('you', H0(0), 100000n);
      return `<p class="bad">Refused: ${r.why}.</p><p>You hold no certificates stamped midnight. The ones from noon don’t count there.</p>`;
    },
  ],
  noon: [
    'Cover noon',
    () => {
      const r = C.m.use('you', H0(12), 100000n);
      return r.ok
        ? '<p>Done. Noon is covered, and those certificates are used up.</p>'
        : `<p class="bad">Refused: ${r.why}.</p><p>Noon is already covered. You can’t claim the same hour twice.</p>`;
    },
  ],
  all: [
    'Cover every hour you can',
    () => {
      for (let h = 0; h < 24; h++) {
        const have = C.m.balance(H0(h), 'you'),
          left = 100000n - C.m.matched('you', H0(h));
        if (have && left) C.m.use('you', H0(h), have < left ? have : left);
      }
      return '<p>That’s everything you can honestly claim. The orange is left over. You could sell it to someone who runs at noon.</p>';
    },
  ],
  new: [
    'Start again',
    () => {
      newCert();
      return C.msg;
    },
  ],
};
$('certBtns').innerHTML = Object.entries(CERT)
  .map(([k, [t]]) => `<button class="${k === 'mid' ? '' : 'q'}" data-k="${k}">${t}</button>`)
  .join('');
$('certBtns').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  C.msg = CERT[b.dataset.k][1]();
  drawCert();
};
newCert();

/* Flex */
function drawFlex() {
  const drop = +$('drop').value,
    game = +$('burn').value,
    h = START + 12 * 24 + 19,
    clk = clock(h - 12),
    fd = feed(clk),
    m = flex(clk, fd, {
      kw: 20000n,
      rate: 500n * D,
      penalty: 250n * D,
      maxHours: 1,
      notice: 3600,
      lastHour: h,
      meterSeries: 'site',
    });
  $('oDrop').value = drop + ' MW';
  $('oGame').value = game + ' MW';
  m.join(0);
  m.join(1);
  m.call(0, h);
  clk.t = (h + 1) * 3600;
  const use = [];
  for (let d = 10; d >= 1; d--) {
    use.push(100 + game);
    both(fd, 'site', h - d * 24, BigInt(100 + game) * 1000n);
  }
  use.push(100 - drop);
  both(fd, 'site', h, BigInt(100 - drop) * 1000n);
  const r = m.settle(h),
    W = 640,
    H = 330,
    w = (W - 20) / 11,
    y = v => H - 30 - (v / 130) * (H - 50),
    base = Number(r.baseline) / 1000,
    net = r.earned - r.fined;
  $('flexChart').innerHTML =
    `<svg class="c" viewBox="0 0 ${W} ${H}" role="img" aria-label="Power used at 7 pm on ten normal days and on the event day">${use.map((v, i) => `<rect x="${10 + i * w + 4}" y="${y(v)}" width="${w - 8}" height="${y(0) - y(v)}" rx="3" fill="${i === 10 ? '#1763c6' : '#b9cbdd'}"/>${game && i < 10 ? `<rect x="${10 + i * w + 4}" y="${y(v)}" width="${w - 8}" height="${y(100) - y(v)}" fill="#e0813a"/>` : ''}`).join('')}<line x1="10" x2="${W - 4}" y1="${y(base)}" y2="${y(base)}" stroke="#c8321f" stroke-width="3" stroke-dasharray="7 5"/><text x="${W - 4}" y="${y(base) - 10}" text-anchor="end" style="font-weight:700;fill:#c8321f">Baseline, ${base} MW</text><text x="${10 + 5 * w}" y="${H - 8}" text-anchor="middle">Ten normal days, 7 pm</text><text x="${10 + 10.5 * w}" y="${H - 8}" text-anchor="middle" style="font-weight:700">Today</text></svg>`;
  const real = Math.min(drop, 20),
    counted = Number(r.dropped) / 1000;
  $('flexSay').innerHTML =
    `<p>The contract counts <b>${counted} MW</b> and pays ${cash(r.earned)}${r.fined ? `, less a ${cash(r.fined)} fine for what you missed` : ''}. You ${net < 0n ? 'lose' : 'get'} <b>${cash(net < 0n ? -net : net)}</b>.</p>` +
    (game && counted > real
      ? `<p class="bad">${counted - real} MW of that never happened. You raised your own baseline by wasting power. The code did what it was told. Catching this takes a better baseline, or a person looking.</p>`
      : game
        ? '<p>Burning extra didn’t earn you anything this time, because 20 MW is the most it pays for. Now drop less than you promised.</p>'
        : drop > 20
          ? '<p>You dropped more than you promised. There’s no extra pay for that.</p>'
          : drop < 20
            ? '<p>You promised 20.</p>'
            : '<p>You kept your promise.</p>');
}
$('drop').oninput = $('burn').oninput = drawFlex;
drawFlex();

/* Chainlink */
function drawFeed() {
  const bad = +$('lie').value,
    src = document.querySelector('[name=src]:checked').value,
    seen = src === 'ok' ? 45n : 450n,
    H = 1000,
    clk = clock(H + 1),
    f = chainlinkFeed(clk, feed(clk), {
      owner: 'us',
      series: 1,
      wait: 7 * 86400,
      lowest: -500n * D,
      highest: 5000n * D,
    });
  const day = n => {
      clk.t = (H + 1) * 3600 + n * 86400;
    },
    ask = pub => {
      const got = agree([...Array(7 - bad).fill(pub), ...Array(bad).fill(300n)]);
      return got === null ? null : { got, r: f.onReport('forwarder', 'us', H, clk.t, [got * D]) };
    };
  $('oLie').value = bad;
  $('fnodes').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const l = i >= 7 - bad;
    return `<i class="${l ? 'lie' : ''}">$${l ? 300 : seen}</i>`;
  }).join('');
  const path = [],
    add = (t, x, c = '') => path.push(`<li class="${c}"><span>${t}</span><span>${x}</span></li>`),
    first = ask(seen);
  add(
    'That evening',
    first
      ? `${bad > 2 ? 'The liars' : `${7 - bad} nodes`} match on $${first.got}. The network signs it, and the contract saves it. It can still change for a week.`
      : `Only ${Math.max(7 - bad, bad)} match, and it takes 5. The network sends nothing.`,
    (first && first.got !== 45n) || !first ? 'no' : '',
  );
  if (src === 'soon') {
    day(1);
    const r = ask(45n);
    add(
      'One day later',
      r
        ? r.got === 45n
          ? 'CAISO corrects it. The network sends $45, and the contract replaces the old price.'
          : 'CAISO corrects it, but the liars still outvote everyone.'
        : 'CAISO corrects it, but the network still can’t agree.',
      r?.got === 45n ? '' : 'no',
    );
  }
  day(7);
  const fin = f.read(1, H),
    x = fin.ok ? Number(fin.value / D) : null;
  add(
    'Seven days later',
    fin.ok
      ? `The price is final at $${x}. Contracts pay on it.`
      : 'There’s still no price. Contracts wait, or skip the hour if the deal says so.',
    x === 45 ? '' : 'no',
  );
  if (src === 'late') {
    day(14);
    ask(45n);
    add(
      'Two weeks later',
      fin.ok ? 'CAISO corrects it. It’s too late, because the money has moved.' : 'CAISO corrects it.',
      'no',
    );
  }
  $('fpath').innerHTML = path.join('');
  $('feedSay').innerHTML = !fin.ok
    ? 'Too many nodes disagree, so nothing goes out. No price is safer than a wrong one.'
    : x === 300
      ? '<b>You fooled it.</b> Five of seven working together can set any price. A real network makes that expensive by using many independent companies.'
      : x === 450
        ? `<b>You fooled it${bad ? '' : ' without a single liar'}.</b> ${bad ? 'The honest nodes' : 'Every node'} faithfully reported a wrong number. Chainlink proves what was published. It can’t know what should have been.`
        : src === 'soon'
          ? 'The mistake was caught in time. That’s what the seven-day wait is for: CAISO has three business days to correct a day-ahead price.'
          : bad
            ? `${bad === 1 ? 'One liar changes' : 'Two liars change'} nothing. Try more.`
            : 'Everyone agrees. Now make some nodes lie, or let CAISO make a mistake.';
}
$('lie').oninput = drawFeed;
for (const r of document.getElementsByName('src')) r.onchange = drawFeed;
drawFeed();
const PI = {
  at: '0x215BffcdbAD4B09bdF2Dc63c375E6DeE81fEb907',
  ask: '0x73f621a8341ecdc4cbe19322cfce42e6308271880ed45d6b121043c7c9cbb0a73cda5362288103db2c19f37bd04b4a05f3c0e43ae5a380496d3d900b515ae8caba83934000000000000000000000000000000000000000000000000000000000',
}; // commitments(index, "SE3", date)
$('pi').onclick = async () => {
  $('pi').disabled = true;
  $('piOut').textContent = 'Asking…';
  const dates = [20260326, 20260327, 20260328, 20260329];
  try {
    const r = await (
      await fetch('https://ethereum-sepolia-rpc.publicnode.com', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          dates.map(d => ({
            jsonrpc: '2.0',
            id: d,
            method: 'eth_call',
            params: [{ to: PI.at, data: PI.ask + d.toString(16).padStart(8, '0') }, 'latest'],
          })),
        ),
      })
    ).json();
    $('piOut').innerHTML =
      '<table><tbody>' +
      dates
        .map(d => {
          const x = r.find(q => q.id === d).result.slice(2),
            when = parseInt(x.slice(192, 256), 16),
            v = Number(BigInt.asIntN(256, BigInt('0x' + x.slice(64, 128)))) / 1e6;
          return `<tr><td>March ${d % 100}, 2026</td><td class="r">${when ? `€${v.toFixed(2)} per MWh` : 'nothing published'}</td></tr>`;
        })
        .join('') +
      '</tbody></table><p>Stockholm’s average price for each day. It stopped after March 28, which is its own lesson: a feed is only as good as whoever keeps it running.</p>';
  } catch {
    $('piOut').textContent = 'The test blockchain didn’t answer. Try again in a minute.';
  }
  $('pi').disabled = false;
};

/* Code */
const FILES = [
    'PowerAuction',
    'PowerSwap',
    'HourlyCertificates',
    'FlexContract',
    'ChainlinkFeed',
    'PowerIndexFeed',
    'Feed',
    'Base',
  ],
  src = {};
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
async function show(f) {
  press(
    $('ftabs'),
    [...$('ftabs').children].find(b => b.textContent === f + '.sol'),
  );
  const get = async n => (src[n] ??= await (await fetch(new URL(`contracts/${n}.sol`, import.meta.url))).text()),
    code = await get(f),
    base = await get('Base');
  $('sol').innerHTML = esc(code).replace(
    /(\/\/[^\n]*)|(&quot;.*?&quot;)|\b(contract|abstract|interface|struct|enum|modifier|mapping|function|constructor|event|external|public|private|internal|view|pure|constant|immutable|indexed|returns|return|require|emit|if|else|for|continue|storage|memory|import|is)\b|\b(address|uint256|int256|bool|bytes)\b/g,
    (m, c, q, w) => `<span class="${c ? 'c' : q ? 'q' : w ? 'w' : 't'}">${m}</span>`,
  );
  const flat = code.includes('import "./Base.sol";')
    ? base + '\n' + code.replace(/^\/\/ SPDX.*\n|^pragma.*\n|^import.*\n/gm, '')
    : code; // Remix gets one file, with nothing to import
  $('remix').href =
    'https://remix.ethereum.org/#code=' + btoa(unescape(encodeURIComponent(flat))).replace(/=+$/, '') + '&lang=en';
}
$('ftabs').innerHTML = FILES.map(f => `<button>${f}.sol</button>`).join('');
$('ftabs').onclick = e => {
  const b = e.target.closest('button');
  if (b) show(b.textContent.slice(0, -4));
};
show('PowerAuction');
