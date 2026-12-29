// "Trade an hour of power": energy/contracts/PowerAuction.sol, played on the model.
import { $, DOLLAR, cash, data, markPressed, setOutput, usd } from '../page.js';
import { HOUR, auction, clock, feed, findPrice, sums } from '../model.js';
import { START } from '../year.js';
import { indexOf, reportTwice, sayTime } from './market.js';

const BOND = 25n; // dollars per MWh a seller puts down
const YOUR_MWH = 100n;
const YOU = 'you';

// Made-up orders for two real hours: who, their limit in dollars, and MWh. `bid` is where the slider starts.
const CASES = [
  {
    name: 'Hot evening',
    index: indexOf('Oct 5', 18),
    bid: 160,
    highestBid: 300,
    sellers: [
      ['Wind farm', 5, 90],
      ['Hydro dam', 35, 60],
      ['Battery', 95, 50],
      ['Gas plant', 140, 80],
      ['Old gas plant', 215, 70],
    ],
    buyers: [
      ['City utility', 300, 130],
      ['Hospital group', 260, 40],
      ['Steel mill', 110, 50],
    ],
  },
  {
    name: 'Spring noon',
    index: indexOf('Apr 22', 12),
    bid: 40,
    highestBid: 100,
    sellers: [
      ['Solar farm', 0, 220],
      ['Wind farm', 5, 60],
      ['Hydro dam', 20, 60],
      ['Gas plant', 45, 80],
    ],
    buyers: [
      ['City utility', 80, 70],
      ['Battery', 12, 50],
      ['Water pumps', 8, 40],
    ],
  },
];

let current = CASES[0];
let game; // { clock, feed, hour, model, message }

function restart() {
  const hour = START + current.index;
  const time = clock(hour - 2);
  const meters = feed(time);
  const model = auction(time, meters, hour, BOND * DOLLAR);
  model.order(YOU, true, BigInt($('bid').value) * DOLLAR, YOUR_MWH);
  for (const [who, limit, mwh] of current.buyers) model.order(who, true, BigInt(limit) * DOLLAR, BigInt(mwh));
  for (const [who, limit, mwh] of current.sellers) model.order(who, false, BigInt(limit) * DOLLAR, BigInt(mwh));
  time.t = hour * HOUR;
  game = { clock: time, feed: meters, hour, model, message: '' };
  draw();
}

function draw() {
  setOutput('bid', usd(Number($('bid').value)));
  const { state } = game.model;
  const rightPrice = Number(findPrice(state.orders) / DOLLAR);
  $('curve').innerHTML = chart(state, rightPrice);
  $('tradeSay').innerHTML = game.message || opening();
  $('tradeBtns').innerHTML = buttons(state, rightPrice);
  $('tradeLed').innerHTML = state.cleared ? ledger(state) : '';
}

const opening = () =>
  `<p>${sayTime(current.index)}. The real market price that hour was <b>${usd(data.price.SP15[current.index], 2)}</b>. These bids are made up.</p><p>Sorting every order is expensive on a blockchain, so the contract doesn’t find the price. You hand it one, and it checks.</p>`;

function buttons({ cleared, settled }, rightPrice) {
  if (settled) return '<button data-new="1">Start again</button>';
  if (cleared)
    return '<button data-run="1">Run the hour</button><button class="q" data-run=".5">Run it, but the biggest seller breaks down halfway</button>';
  const lower = Math.max(0, rightPrice - 10);
  const higher = rightPrice + 10;
  return `<button data-p="${rightPrice}">Hand in ${usd(rightPrice)}</button><button class="q" data-p="${lower}">Try ${usd(lower)}, to pay less</button><button class="q" data-p="${higher}">Try ${usd(higher)}, to earn more</button>`;
}

// The two curves: orders side by side, each as wide as its MWh and as high as its limit.
function stepsOf(orders, direction) {
  let end = 0;
  return [...orders]
    .sort((a, b) => direction * Number(a.limit - b.limit))
    .map(({ who, limit, mwh }) => {
      const start = end;
      end += Number(mwh);
      return { who, start, end, price: Number(limit / DOLLAR) };
    });
}
function chart({ orders, cleared }, rightPrice) {
  const WIDTH = 640;
  const HEIGHT = 330;
  const LEFT = 44;
  const sellers = stepsOf(
    orders.filter(order => !order.buy),
    1,
  );
  const buyers = stepsOf(
    orders.filter(order => order.buy),
    -1,
  );
  const mostMwh = Math.max(sellers.at(-1).end, buyers.at(-1).end);
  const highestLimit = Math.max(...orders.map(({ limit }) => Number(limit / DOLLAR)));
  const x = mwh => LEFT + (mwh / mostMwh) * (WIDTH - LEFT - 10);
  const y = price => HEIGHT - 26 - (price / (highestLimit * 1.08)) * (HEIGHT - 44);
  const floor = y(0);
  const middle = ({ start, end }) => (x(start) + x(end)) / 2;

  const path = steps =>
    steps.map(({ start, end, price }, i) => `${i ? 'L' : 'M'}${x(start)} ${y(price)}L${x(end)} ${y(price)}`).join('');
  const priceLabel = price => `<text x="38" y="${y(price) + 4}" text-anchor="end">${usd(price)}</text>`;
  // A seller's name goes under its step, unless it would run into the axis.
  const sellerName = step => {
    const height = y(step.price);
    const labelY = height + 34 < floor ? height + 21 : floor + 19;
    return `<text x="${middle(step)}" y="${labelY}" text-anchor="middle">${step.who}</text>`;
  };
  const you = buyers.find(({ who }) => who === YOU);
  const yourStep = `<path d="M${x(you.start)} ${y(you.price)}L${x(you.end)} ${y(you.price)}" stroke="#0d2440" stroke-width="9"/><text x="${middle(you)}" y="${y(you.price) - 12}" text-anchor="middle" style="font-weight:700">You</text>`;
  const clearing = () => {
    const { demand, supply } = sums(orders, BigInt(rightPrice) * DOLLAR);
    const traded = x(Number(demand < supply ? demand : supply));
    const height = y(rightPrice);
    return `<line x1="${LEFT}" x2="${traded}" y1="${height}" y2="${height}" stroke="#0d2440" stroke-width="2" stroke-dasharray="6 5"/><circle cx="${traded}" cy="${height}" r="8" fill="#ffe552" stroke="#0d2440" stroke-width="3"/>`;
  };
  return `<svg class="c" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Sellers and buyers meet at ${usd(rightPrice)}"><line x1="${LEFT}" x2="${WIDTH - 10}" y1="${floor}" y2="${floor}" stroke="#9fb3c8"/>${[0, highestLimit / 2, highestLimit].map(priceLabel).join('')}<text x="${WIDTH - 10}" y="${HEIGHT - 6}" text-anchor="end">MWh</text>
    <path d="${path(sellers)}" fill="none" stroke="#e0813a" stroke-width="5"/><path d="${path(buyers)}" fill="none" stroke="#1763c6" stroke-width="5"/>
    ${sellers.map(sellerName).join('')}
    ${yourStep}
    ${cleared ? clearing() : ''}</svg>`;
}

function ledger({ orders, credit, price, settled }) {
  const row = ({ who, buy, limit, mwh, filled, delivered }) => {
    const putIn = buy ? limit * mwh : BOND * DOLLAR * mwh;
    const net = (credit[who] || 0n) - putIn;
    const outcome = settled ? (net > 0n ? '+' : '') + cash(net) : filled ? cash(price) : 'no trade';
    const cells = [
      `${buy ? 'up to' : 'from'} ${cash(limit)}`,
      `${buy ? 'bought' : 'sold'} ${filled}`,
      settled && !buy && filled ? Number(delivered) / 1000 : '',
      outcome,
    ];
    const isYou = who === YOU;
    return `<tr class="${isYou ? 'me' : ''}"><td>${isYou ? 'You, the data center' : who}</td>${cells.map(cell => `<td class="number">${cell}</td>`).join('')}</tr>`;
  };
  const heads = ['Their limit', 'Traded', settled ? 'Delivered' : '', settled ? 'Ends up with' : 'Price'];
  return `<table><thead><tr><th>Who</th>${heads.map(head => `<th class="number">${head}</th>`).join('')}</tr></thead><tbody>${orders.map(row).join('')}</tbody></table>`;
}

function handIn(price) {
  const result = game.model.clear(BigInt(price) * DOLLAR);
  const you = game.model.state.orders[0];
  if (result.ok) {
    const outcome = you.filled
      ? `You were ready to pay ${cash(you.limit)}. You pay ${usd(price)}, and so does everyone else. The contract hands back the rest.`
      : 'Your limit was too low, so you get no power this hour and all your money back.';
    return `<p>Accepted. ${result.volume} MWh trades at <b>${usd(price)}</b>.</p><p>${outcome}</p>`;
  }
  return result.why === 'price too low'
    ? `<p class="bad">Refused: price too low.</p><p>At ${usd(price)}, someone willing to pay more would go without. The contract added up both sides and caught it.</p>`
    : `<p class="bad">Refused: price too high.</p><p>A lower price would still work, so ${usd(price)} would overcharge the buyers.</p>`;
}

// Runs the hour. The biggest seller delivers only this share of what it sold.
function runHour(share) {
  const sellers = game.model.state.orders.filter(order => !order.buy);
  const biggest = sellers.reduce((most, order) => (order.filled > most.filled ? order : most));
  game.clock.t += 2 * HOUR;
  for (const seller of sellers) {
    const kwh = Number(seller.filled) * 1000 * (seller === biggest ? share : 1);
    reportTwice(game.feed, seller.who, game.hour, BigInt(Math.round(kwh)));
  }
  const { pot } = game.model.settle();
  return share === 1
    ? '<p>Every seller’s meter shows what it promised, so everyone is paid in full.</p>'
    : `<p class="bad">${biggest.who} delivered half.</p><p>It’s paid for that half. It loses the price and a ${usd(Number(BOND))} bond on every missing MWh. The buyers split <b>${cash(pot)}</b>, and nobody had to sue.</p>`;
}

$('tradeBtns').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { p: price, run: share } = button.dataset;
  if (button.dataset.new) return restart();
  game.message = price ? handIn(Number(price)) : runHour(Number(share));
  draw();
};
$('hours').innerHTML = CASES.map(({ name }, i) => `<button data-i="${i}">${name}</button>`).join('');
$('hours').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  current = CASES[button.dataset.i];
  markPressed($('hours'), button);
  $('bid').max = current.highestBid;
  $('bid').value = current.bid;
  restart();
};
$('bid').oninput = restart;
markPressed($('hours'), $('hours').children[0]);
restart();
