// "Lock in a price": a week of energy/contracts/PowerSwap.sol, on real prices and wind.
import {
  $,
  DOLLAR,
  absolute,
  cash,
  data,
  markPressed,
  microdollars,
  prefersReducedMotion,
  setOutput,
  shortUsd,
  usd,
} from '../page.js';
import { HOUR, clock, feed, swap } from '../model.js';
import { HOURS, START, local } from '../year.js';
import { indexOf, reportTwice, sayTime } from './market.js';

const WEEKS = [
  { name: 'October heat wave', from: indexOf('Oct 4', 0) },
  { name: 'Spring glut', from: indexOf('Apr 20', 0) },
  { name: 'December', from: indexOf('Dec 8', 0) },
];
const WEEK = 7 * 24;
const FARM_MW = 100;
const HOURS_TO_ANSWER = 6; // a margin call
// Side 0 is you and side 1 is the wind farm. Their verbs differ: "You have", "The wind farm has".
const SIDES = ['You', 'The wind farm'];
const pick = (side, yours, farms) => (side === 0 ? yours : farms);

let week = WEEKS[0];
let timer = null;
let game; // { clock, feed, model, log, total, last, margin }

function stop() {
  clearInterval(timer);
  timer = null;
}

function restart() {
  stop();
  const strike = Number($('strike').value);
  const margin = Number($('margin').value) * 1000;
  setOutput('strike', usd(strike));
  setOutput('margin', shortUsd(margin));
  const firstHour = START + week.from;
  const time = clock(firstHour - 1);
  const readings = feed(time);
  const model = swap(time, readings, {
    strike: BigInt(strike) * DOLLAR,
    firstHour,
    hourCount: WEEK,
    margin: BigInt(margin) * DOLLAR,
    minimum: BigInt(margin / 2) * DOLLAR,
    cure: HOURS_TO_ANSWER * HOUR,
    skipNegative: false,
    priceSeries: 'price',
    meterSeries: 'wind',
  });
  model.join(0);
  model.join(1);
  time.t = firstHour * HOUR;
  game = { clock: time, feed: readings, model, log: [], total: 0n, last: null, margin };
  draw();
}

// Settles one hour and does what each side would do next. Returns whether the deal is still running.
function step() {
  const { model } = game;
  const { state } = model;
  if (state.status !== 'Live') return false;
  const hour = state.nextHour;
  const index = hour - START;
  const note = (text, isBad = false) => game.log.unshift({ time: sayTime(index), text, isBad });
  game.clock.t = (hour + 1) * HOUR;
  const windKwh = Math.round(data.windSP15[index] * FARM_MW * HOURS * 1000);
  reportTwice(game.feed, 'price', hour, microdollars(data.price.SP15[index]));
  reportTwice(game.feed, 'wind', hour, BigInt(windKwh));

  const calledBefore = [...state.calledAt];
  game.last = model.settle();
  game.total += game.last.toBuyer;
  for (const side of [0, 1])
    if (state.calledAt[side] && !calledBefore[side])
      note(
        `Margin call. ${SIDES[side]} ${pick(side, 'have', 'has')} ${cash(state.held[side])} left and must top up within ${HOURS_TO_ANSWER} hours.`,
        true,
      );
  if (state.status === 'Live') for (const side of [0, 1]) if (state.calledAt[side]) answerCall(side, note);
  if (state.shortfall)
    note(`The collateral ran out. The contract ends the deal, and ${cash(state.shortfall)} goes unpaid.`, true);
  if (state.status === 'Done') note('The week is over. Both sides can take their money out.');
  return state.status === 'Live';
}

function answerCall(side, note) {
  const { model } = game;
  const { state, terms } = model;
  if ($('cure').checked) {
    const amount = terms.margin - state.held[side];
    model.topUp(side, amount);
    note(`${SIDES[side]} ${pick(side, 'put', 'puts')} in ${cash(amount)}. The deal goes on.`);
  } else if (game.clock.t >= state.calledAt[side] + terms.cure) {
    const other = 1 - side;
    const { fee } = model.terminate(other);
    note(
      `Nobody answered. ${SIDES[other]} ${pick(other, 'end', 'ends')} the deal and ${pick(other, 'take', 'takes')} ${cash(fee)} of what’s left.`,
      true,
    );
  }
}

function draw() {
  const { model, last, log } = game;
  const { state } = model;
  const hoursRun = state.nextHour - model.terms.firstHour;
  const isOver = state.status !== 'Live';
  $('swChart').innerHTML = chart(hoursRun);
  $('swHour').textContent = hoursRun ? sayTime(Math.min(HOURS - 1, week.from + hoursRun - 1)) : 'Ready';
  $('swNow').textContent = last ? `${cash(last.price, 2)} × ${Math.round(Number(last.kwh) / 1000)} MWh` : '';
  $('swHeld').innerHTML = collateralBars(state.held, model.terms.minimum);
  $('swSay').innerHTML = hoursRun
    ? standing(state)
    : '<p>Nobody has settled an hour yet. The red marks show the minimum collateral.</p>';
  $('swLog').innerHTML = log
    .slice(0, 6)
    .map(({ time, text, isBad }) => `<li><span>${time}</span><span class="${isBad ? 'no' : ''}">${text}</span></li>`)
    .join('');
  $('swPlay').textContent = timer ? 'Pause' : isOver ? 'Start again' : 'Play the week';
  $('swStep').disabled = isOver || !!timer;
}

function standing({ status, shortfall }) {
  const { total } = game;
  const winner = total > 0n ? 'the farm has paid you' : 'you’ve paid the farm';
  const soFar = total === 0n ? 'You’re even.' : `So far ${winner} <b>${cash(absolute(total))}</b>.`;
  if (status === 'Live') return `<p>${soFar}</p>`;
  let ending = 'The deal ended early. You’re back to paying the market price.';
  if (status === 'Done') ending = 'The deal ran to the end.';
  else if (shortfall)
    ending = 'One bad hour was bigger than the collateral behind it. That gap is the risk you’re left with.';
  return `<p>${soFar}</p><p>${ending}</p>`;
}

function collateralBars(held, minimum) {
  const dollars = held.map(amount => Number(amount) / 1e6);
  const scale = Math.max(game.margin * 2, ...dollars);
  const share = value => (value / scale) * 100;
  return held
    .map(
      (amount, side) =>
        `<div class="holding"><span>${SIDES[side]}</span><div style="--c:${pick(side, '#1763c6', '#e0813a')};--w:${share(dollars[side])}%;--l:${share(Number(minimum) / 1e6)}%"><span></span><em></em></div><output>${cash(amount)}</output></div>`,
    )
    .join('');
}

function chart(hoursRun) {
  const WIDTH = 640;
  const HEIGHT = 230;
  const LEFT = 40;
  const strike = Number($('strike').value);
  const prices = data.price.SP15.slice(week.from, week.from + WEEK);
  const highest = Math.max(...prices);
  const top = Math.max(strike, highest) * 1.05 + 5;
  const bottom = Math.min(0, ...prices);
  const x = hour => LEFT + (hour / WEEK) * (WIDTH - LEFT - 6);
  const y = price => 10 + ((top - price) / (top - bottom)) * (HEIGHT - 34);
  const barWidth = (WIDTH - LEFT - 6) / WEEK + 0.3; // a little overlap hides the seams

  // Green hours are the ones where the farm pays you.
  const settled = prices.slice(0, hoursRun).map((price, i) => {
    const height = Math.abs(y(price) - y(strike));
    return `<rect x="${x(i)}" y="${Math.min(y(price), y(strike))}" width="${barWidth}" height="${height}" fill="${price > strike ? '#7cc9a5' : '#ffc08f'}"/>`;
  });
  const line = prices.map((price, i) => `${i ? 'L' : 'M'}${x(i + 0.5).toFixed(1)} ${y(price).toFixed(1)}`);
  const hasRoomForHighest = Math.abs(y(top - 5) - y(strike)) > 22;
  const dayLabels = Array.from({ length: 7 }, (_, day) => {
    const noon = day * 24 + 12;
    return `<text x="${x(noon)}" y="${HEIGHT - 4}" text-anchor="middle">${local(week.from + noon).label}</text>`;
  });
  return [
    `<svg class="c" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Hourly price against your fixed price">`,
    ...settled,
    `<path d="${line.join('')}" fill="none" stroke="#0d2440" stroke-width="2"/>`,
    `<line x1="${LEFT}" x2="${WIDTH - 6}" y1="${y(strike)}" y2="${y(strike)}" stroke="#1763c6" stroke-width="3"/>`,
    `<text x="34" y="${y(strike) + 4}" text-anchor="end" style="font-weight:700;fill:#1763c6">${usd(strike)}</text>`,
    hasRoomForHighest ? `<text x="34" y="${y(highest) + 4}" text-anchor="end">${usd(highest)}</text>` : '',
    ...dayLabels,
    hoursRun
      ? `<line x1="${x(hoursRun)}" x2="${x(hoursRun)}" y1="8" y2="${HEIGHT - 24}" stroke="#c8321f" stroke-width="2"/>`
      : '',
    '</svg>',
  ].join('');
}

$('swPlay').onclick = () => {
  if (timer) stop();
  else if (game.model.state.status !== 'Live') return restart();
  else if (prefersReducedMotion()) while (step());
  else
    timer = setInterval(() => {
      if (!step()) stop();
      draw();
    }, 60);
  draw();
};
$('swStep').onclick = () => {
  step();
  draw();
};
$('weeks').innerHTML = WEEKS.map(({ name }, i) => `<button data-i="${i}">${name}</button>`).join('');
$('weeks').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  week = WEEKS[button.dataset.i];
  markPressed($('weeks'), button);
  restart();
};
for (const id of ['strike', 'margin', 'cure']) $(id).oninput = restart;
markPressed($('weeks'), $('weeks').children[0]);
restart();
