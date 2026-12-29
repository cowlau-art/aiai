// The deal at the top of the page: the AI or the switches write it, and then a year of real hours runs through it.
import { sayWhole } from '../src/shared.js';
import { wire } from '../src/terms.js';
import {
  CLAUSES,
  REQUIRED,
  clausesIn,
  decisions,
  fromCents,
  parse,
  sheet,
  solidity,
  usd as sayCents,
} from './agreement.js';
import { startChat } from './chat.js';
import { $, absolute, cash, escape, highlight, prefersReducedMotion, remixUrl } from './page.js';
import { MARKET, startYear } from './run.js';
import { HOURS, START, local, say } from './year.js';

const clauseById = Object.fromEntries(CLAUSES.map(clause => [clause.id, clause]));
const wholeMwh = kwh => sayWhole(Math.round(Number(kwh) / 1000));

let deal = parse(
  'Buy 100 MW of wind for 12 months. The price is fixed at $40. Each side leaves $4,000,000, and tops up within 3 days if it falls below $2,000,000.',
).deal;
let run; // the year on the page
let preview; // the same year, already run to the end
let timer = null;

/* ---- the deal */
// What a lawyer would open with, sized to the deal. Money is in cents.
const usualTerms = ({ size }) => ({
  stop: 0,
  cap: 10000,
  most: size.mw * 2,
  promise: { mwh: size.mw * 550, rate: 2000, cap: size.mw * 1e6 },
  storm: true,
  dispute: 10,
  missing: 5,
  exit: { days: 30, fee: size.mw * 2e5 },
});
const hasEveryClause = () => CLAUSES.every(({ id }) => id in deal);

const redrawSheet = wire($('sheet'), { get: () => sheet(deal), show: showCode });

function setDeal(terms) {
  // Always in the same order, so the same deal gives the same contract.
  deal = Object.fromEntries(CLAUSES.filter(({ id }) => id in terms).map(({ id }) => [id, terms[id]]));
  const { code, lines } = solidity(deal);
  $('clauses').innerHTML = CLAUSES.map(clauseSwitch).join('');
  $('lawyers').textContent = hasEveryClause() ? 'Send the lawyers home' : 'Send in the lawyers';
  $('count').innerHTML =
    `<p><b>${Object.keys(deal).length}</b>terms</p><p><b>${decisions(code)}</b>decisions in the code</p><p><b>${lines.length}</b>lines</p>`;
  $('live').innerHTML = lines.map(codeLine).join('');
  redrawSheet();
  $('remix2').href = remixUrl(code);
  // A run nobody sees finds the moments worth jumping to.
  preview = startYear(deal);
  while (preview.step());
  restart();
}

function clauseSwitch({ id, name, law, say }) {
  const isOn = id in deal;
  const words = escape(say(isOn ? deal[id] : usualTerms(deal)[id]));
  const label = `<span>${words}</span><span class="legal-name">${law}</span>`;
  return REQUIRED.includes(id)
    ? `<label class="fix"><input type="checkbox" checked disabled aria-label="${name}">${label}</label>`
    : `<label class="${isOn ? '' : 'off'}"><input type="checkbox" data-c="${id}" ${isOn ? 'checked' : ''}>${label}</label>`;
}

function codeLine({ text, clause }) {
  const isExtra = clause && !REQUIRED.includes(clause);
  return `<div data-l="${clause}" class="${isExtra ? 'own' : ''}">${highlight(text) || ' '}</div>`;
}

// Jumps from a line on the term sheet to the function behind it, comments included.
function showCode(fn) {
  const rows = [...$('live').children];
  for (const row of rows) row.classList.remove('hit');
  let first = rows.findIndex(row => row.textContent.startsWith(`    function ${fn}(`));
  if (first < 0) return;
  const last = rows.findIndex((row, i) => i > first && row.textContent === '    }');
  while (/^ {4}\/\//.test(rows[first - 1].textContent)) first--;
  for (const row of rows.slice(first, last + 1)) row.classList.add('hit');
  $('live').closest('section').querySelector('.code-heading').scrollIntoView();
  $('live').scrollTop = rows[first].offsetTop - rows[0].offsetTop - 20;
  $('live').focus({ preventScroll: true });
}

$('clauses').onchange = event => {
  const id = event.target.dataset.c;
  if (!id) return;
  const terms = { ...deal };
  if (event.target.checked) terms[id] = usualTerms(deal)[id];
  else delete terms[id];
  setDeal(terms);
  $('clauses').querySelector(`[data-c=${id}]`).focus({ preventScroll: true });
};
$('lawyers').onclick = () => {
  if (hasEveryClause()) setDeal(Object.fromEntries(REQUIRED.map(id => [id, deal[id]])));
  else setDeal({ ...usualTerms(deal), ...deal });
};

/* ---- the picture */
function draw() {
  const { state } = run.model;
  const { last } = run;
  const isOver = state.status === 'Over';
  const isMissing = run.isStuck || last?.skipped === 'missing';
  $('when').textContent = last ? sayHour(last.hour - START) : 'November 1, midnight';
  $('grid').innerHTML = gridCard(last, isMissing);
  $('nodes').innerHTML =
    `<i class="${last && !isMissing ? '' : 'no'}">${!last ? '' : isMissing ? '?' : '✓'}</i>`.repeat(7);
  $('link').textContent = chainlinkCard(last, isMissing);
  const active = activeClauses(state, last);
  $('rules').innerHTML = ruleList(state, last, active);
  $('money').innerHTML = moneyCard(state, last, isOver);
  drawStrip(last);
  lightUpCode(active, last);

  const isWaiting = run.disputedBill !== null || run.isStuck;
  $('play').textContent = timer ? 'Pause' : isOver ? 'Play it again' : 'Play the year';
  $('play').disabled = isWaiting;
  for (const id of ['hour', 'month']) $(id).disabled = isOver || !!timer || isWaiting;
  $('pipe').classList.toggle('on', !!timer);
  $('jump').innerHTML = 'Jump to when ' + jumpButtons();
  $('trouble').innerHTML = troubleButtons(state, isOver);
  $('runLog').innerHTML = run.log.slice(0, 7).map(logLine).join('');
}

const sayHour = i => {
  const { label, hour } = local(Math.min(HOURS - 1, Math.max(0, i)));
  return `${label}, ${say(hour)}`;
};
const logLine = ({ nextHour, text, isBad }) =>
  `<li><span>${sayHour(nextHour - START - 1)}</span><span class="${isBad ? 'no' : ''}">${escape(text)}</span></li>`;

function gridCard(last, isMissing) {
  if (!last) return '<small>Press play to start the clock.</small>';
  if (isMissing) return '<small>Market price</small><span class="reading">missing</span>';
  // An hour skipped for a storm has no price or meter reading in its result.
  const price = last.price ?? MARKET[last.hour - START];
  return `<small>Market price per MWh</small><span class="reading">${cash(price, 2)}</span><small style="margin-top:12px">The ${deal.size.fuel} farm made</small><span class="reading">${wholeMwh(last.meter ?? 0n)} <u>MWh</u></span>`;
}

function chainlinkCard(last, isMissing) {
  if (!last) return 'Contracts can’t look anything up themselves. This is how the price gets in.';
  return isMissing
    ? 'Nobody found a price, so the network sends nothing.'
    : 'All seven match, so the network signs the price and hands it over. A week later, once corrections are done, it’s final.';
}

// The clauses that are doing something right now.
function activeClauses(state, last) {
  const active = new Set(Object.keys(last?.did || {}));
  if (state.calledAt.some(Boolean)) active.add('margin');
  if (state.bills.some(bill => bill.disputed)) active.add('dispute');
  if (state.leaver) active.add('exit');
  return active;
}

// What each clause says about the last hour. The ones in PRICE_RULES only apply if the hour wasn't skipped.
const PRICE_RULES = {
  price({ price, rawGap }, { low, high }) {
    const market = cash(price, 2);
    if (!rawGap) return `${market} is inside your range. Nobody owes anything.`;
    const gap = cash(absolute(rawGap), 2);
    return rawGap > 0n
      ? `${market} is above ${sayCents(high)}. The farm owes you ${gap} per MWh.`
      : `${market} is below ${sayCents(low)}. You owe the farm ${gap} per MWh.`;
  },
  stop({ price, did }, stop) {
    if (did.stop) return `Below ${sayCents(stop)}, so nobody pays after all.`;
    return price < fromCents(stop) ? `Below ${sayCents(stop)}. Nobody pays.` : `Not below ${sayCents(stop)}. Carry on.`;
  },
  cap: ({ did }, cap) =>
    did.cap ? `Too much. Cut to ${sayCents(cap)} per MWh.` : `Under the farm’s ${sayCents(cap)} limit.`,
  most: ({ meter, did }, most) =>
    did.most
      ? `The farm made ${wholeMwh(meter)} MWh. Only ${sayWhole(most)} count.`
      : `${wholeMwh(meter)} MWh is under the ${sayWhole(most)} limit.`,
};
const OTHER_RULES = {
  size: ({ last, state }) => `Hour ${sayWhole(last.hour - START + 1)} of ${sayWhole(state.endHour - START)}.`,
  promise: ({ state }, { mwh }) =>
    state.made >= BigInt(mwh) * 1000n
      ? `Promise kept: ${wholeMwh(state.made)} MWh this month.`
      : `${wholeMwh(state.made)} of the ${sayWhole(mwh)} MWh promised this month.`,
  storm: ({ last }) => (last.did.storm ? 'Storm hour, and the judge agreed. Skip it.' : 'No storm claimed.'),
  dispute({ state }) {
    const disputed = state.bills.findIndex(bill => bill.disputed);
    if (disputed >= 0) return `Bill ${disputed + 1} is in dispute. Waiting for the judge.`;
    return state.paidBills < state.bills.length
      ? `Bill ${state.paidBills + 1} can still be disputed.`
      : 'No bill to dispute.';
  },
  missing: ({ last }, days) => (last.did.missing ? `No price for ${days} days. Skip the hour.` : 'The price arrived.'),
  exit: ({ state }) =>
    state.leaver
      ? `${state.leaver === 1 ? 'You’re' : 'The farm is'} leaving. ${sayWhole(state.endHour - state.nextHour)} hours left.`
      : 'Nobody is leaving.',
  margin({ state }, { min, days }) {
    const side = state.calledAt.findIndex(Boolean);
    return side < 0
      ? `Both sides are above ${sayCents(min)}.`
      : `${run.names[side]} must top up within ${days} day${days === 1 ? '' : 's'}.`;
  },
};
function ruleText({ id, say }, state, last) {
  const terms = deal[id];
  if (!last && id === 'size') return `${sayWhole(state.endHour - START)} hours to go.`;
  if (!last && id !== 'margin') return say(terms);
  if (id in PRICE_RULES) return last.skipped ? '' : PRICE_RULES[id](last, terms);
  return OTHER_RULES[id]({ last, state }, terms);
}
function ruleList(state, last, active) {
  const rows = clausesIn(deal)
    .map(clause => ({ id: clause.id, text: ruleText(clause, state, last) }))
    .filter(({ text }) => text)
    .map(({ id, text }) => `<li class="${active.has(id) ? 'hit' : ''}">${escape(text)}</li>`);
  if (run.isStuck) rows.push('<li class="stuck">Waiting for a price. The deal has no rule for this.</li>');
  return rows.join('');
}

function moneyCard(state, last, isOver) {
  const headline = () => {
    if (!last) return 'Both sides have put in their collateral.';
    if (isOver)
      return `Finished. ${run.paidToYou >= 0n ? 'The farm paid you' : 'You paid the farm'} ${cash(absolute(run.paidToYou))} in all.`;
    const owed = cash(absolute(last.toBuyer));
    if (last.toBuyer === 0n) return 'Nothing owed this hour.';
    return last.toBuyer > 0n ? `This hour the farm owes you ${owed}.` : `This hour you owe the farm ${owed}.`;
  };
  const billSoFar = () => {
    if (state.running === 0n) return 'even';
    return `${cash(absolute(state.running))} to ${state.running > 0n ? 'you' : 'the farm'}`;
  };
  const collateral = Number(fromCents(deal.margin.amount));
  const minimum = Number(fromCents(deal.margin.min));
  const full = Math.max(collateral * 2, ...state.held.map(Number));
  const bars = state.held.map(
    (held, side) =>
      `<div class="holding"><span>${run.names[side]}</span><output>${cash(held)}</output><div style="--c:${side === 0 ? '#1763c6' : '#e0813a'};--w:${(Number(held) / full) * 100}%;--l:${(minimum / full) * 100}%"><span></span><em></em></div></div>`,
  );
  return `<p class="owe">${headline()}</p>${isOver ? '' : `<small>This month’s bill so far: ${billSoFar()}</small>`}${bars.join('')}`;
}

// One bar for each day: up if the farm owed you, down if you owed the farm. Days that haven't run yet are faint.
function drawStrip(last) {
  const WIDTH = 720;
  const HEIGHT = 70;
  const MIDDLE = HEIGHT / 2;
  const context = $('strip').getContext('2d');
  const dayCount = deal.size.months * 30;
  const dayWidth = WIDTH / dayCount;
  const biggest = Math.max(1, ...preview.days.map(dollars => Math.abs(dollars || 0)));
  context.clearRect(0, 0, WIDTH, HEIGHT);
  for (let day = 0; day < dayCount; day++) {
    const isDone = day < run.days.length;
    const dollars = (isDone ? run.days : preview.days)[day] || 0;
    // Square roots, so one huge day doesn't flatten the rest.
    const height = Math.sqrt(Math.abs(dollars) / biggest) * 32;
    context.globalAlpha = isDone ? 1 : 0.22;
    context.fillStyle = dollars > 0 ? '#1763c6' : '#e0813a';
    const top = dollars > 0 ? MIDDLE - height : MIDDLE;
    context.fillRect((day * WIDTH) / dayCount, top, Math.max(1, dayWidth - 0.5), height);
  }
  context.globalAlpha = 1;
  context.fillStyle = '#0d2440';
  context.fillRect(0, MIDDLE - 0.5, WIDTH, 1);
  if (last) {
    const now = (((last.hour - START) / 24) * WIDTH) / dayCount;
    context.fillRect(Math.min(WIDTH - 2, now), 0, 2, HEIGHT);
  }
}

// Highlights the lines of the clauses that changed this hour's result, and scrolls to the first one that isn't up among
// the constants.
function lightUpCode(active, last) {
  const pre = $('live');
  const rows = [...pre.children];
  for (const row of rows) row.classList.toggle('lit', active.has(row.dataset.l));
  if (timer || !last) return;
  const pastConstants = rows[rows.length >> 2].offsetTop;
  const lit = rows.find(row => row.classList.contains('lit') && row.offsetTop > pastConstants);
  if (lit) pre.scrollTop = lit.offsetTop - pre.offsetTop - 120;
}

const MOMENTS = {
  price: 'the price rule first pays',
  stop: 'the price goes negative',
  cap: 'the farm hits its limit',
  most: 'the volume limit cuts in',
  promise: 'the farm falls short',
  margin: 'someone has to top up',
};
const jumpButtons = () =>
  Object.entries(MOMENTS)
    .filter(([id]) => preview.firstHours[id])
    .map(([id, text]) => `<button data-j="${preview.firstHours[id]}">${text}</button>`)
    .join('');

/* ---- playing it */
function stop() {
  clearInterval(timer);
  timer = null;
}
function restart() {
  stop();
  run = startYear(deal);
  draw();
}
function play() {
  if (timer) {
    stop();
    return draw();
  }
  if (run.model.state.status === 'Over') restart();
  if (prefersReducedMotion()) while (run.step());
  else timer = setInterval(playHalfDay, 60);
  draw();
}
function playHalfDay() {
  for (let i = 0; i < 12 && timer; i++) if (!run.step()) stop();
  draw();
}
$('play').onclick = play;
$('again').onclick = restart;
$('hour').onclick = () => {
  run.step();
  draw();
};
$('month').onclick = () => {
  const { bills } = run.model.state;
  const count = bills.length;
  while (run.step() && bills.length === count);
  draw();
};
$('jump').onclick = event => {
  const button = event.target.closest('[data-j]');
  if (!button) return;
  stop();
  run = startYear(deal);
  while (run.model.state.nextHour <= Number(button.dataset.j) && run.step());
  draw();
};

/* ---- making trouble */
function troubleButtons({ bills }, isOver) {
  const answer = (id, text) => `<button class="ask" data-t="${id}">${text}</button>`;
  if (run.disputedBill !== null) {
    const amount = cash(absolute(bills[run.disputedBill].toBuyer));
    return `Your bill of ${amount} is with the judge. ${answer('half', 'The judge cuts it in half')}${answer('stand', 'The judge lets it stand')}`;
  }
  if (run.isStuck) return answer('found', 'CAISO publishes the price after all');
  if (isOver) return '';
  return `Make trouble: <button data-t="storm">A storm stops the farm for 10 days</button><button data-t="hole">Prices go missing for a day</button><button data-t="dispute">You dispute the last bill</button><button data-t="broke">The farm runs out of money</button><button data-t="leave">You want out</button>`;
}
const noClause = (id, text) => run.note(`${text} Switch on “${clauseById[id].law}” above to see the difference.`, true);

const TROUBLE = {
  storm() {
    const { model } = run;
    const from = model.state.nextHour;
    const to = from + 10 * 24;
    run.setStorm(from, to);
    if (!deal.storm) return noClause('storm', 'A storm stops the farm for ten days, and the deal doesn’t excuse it.');
    const claim = model.claimStorm(1, from, to);
    model.answerStorm('judge', true);
    run.note(
      claim.ok
        ? 'A storm stops the farm. It asks to be excused for ten days, and the judge agrees.'
        : 'The farm is already excused.',
    );
  },
  hole() {
    const from = run.model.state.nextHour;
    run.setMissing(from, from + 24);
    if (deal.missing)
      run.note(`Prices stop for a day. The contract waits ${deal.missing} days for each one, then moves on.`);
    else run.note('Prices stop for a day.', true);
  },
  found() {
    run.setMissing(0, 0);
    run.isStuck = false;
    run.note('The missing prices arrive, and the contract picks up where it stopped.');
  },
  dispute() {
    if (!deal.dispute) return noClause('dispute', 'This deal has no way to argue about a bill.');
    const { model } = run;
    const { bills } = model.state;
    const result = model.dispute(0);
    if (result.ok) {
      run.disputedBill = bills.length - 1;
      run.note(`You dispute bill ${bills.length}. The money stays put until the judge answers.`);
    } else if (result.why === 'nothing to dispute') {
      run.note(`No open bill right now. Go to the next bill, then dispute it within ${deal.dispute} days.`, true);
    } else run.note(`Refused: ${result.why}.`, true);
  },
  half: () => settleDispute(true),
  stand: () => settleDispute(false),
  broke() {
    run.isFarmBroke = true;
    run.note('The farm has no more money to add. If it needs to top up, it can’t.', true);
  },
  leave() {
    if (!deal.exit) return noClause('exit', 'Nobody can leave this deal early.');
    const result = run.model.leave(0);
    if (result.ok)
      run.note(`You give ${deal.exit.days} days’ notice. The ${sayCents(deal.exit.fee)} fee goes on the last bill.`);
    else run.note(`Refused: ${result.why}.`, true);
  },
};
function settleDispute(cutInHalf) {
  const index = run.disputedBill;
  const { toBuyer } = run.model.state.bills[index];
  const ruling = cutInHalf ? toBuyer / 2n : toBuyer;
  run.model.rule('judge', index, ruling);
  run.disputedBill = null;
  run.note(
    cutInHalf
      ? `The judge cuts bill ${index + 1} to ${cash(absolute(ruling))}.`
      : `The judge lets bill ${index + 1} stand.`,
  );
  run.settleUp();
}
$('trouble').onclick = event => {
  const kind = event.target.closest('[data-t]')?.dataset.t;
  if (!kind) return;
  TROUBLE[kind]();
  draw();
};

startChat({ getDeal: () => deal, setDeal });
setDeal(deal);
