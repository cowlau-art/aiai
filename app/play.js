// "Play it through": pretend people, pretend money and a clock, following the same rules as the contract.
import { sayDuration, sayMoney, seconds, simulate } from '../src/index.js';
import { KINDS } from '../src/kinds.js';
import { about, cents2 } from '../src/shared.js';
import { drawFlow, drawTrace } from './diagram.js';
import { movesFor } from './moves.js';
import { drawOracle, feedPrice, resetOracle, startOracle } from './oracle.js';
import { $, capitalize, escapeHtml, midSentence, refocus } from './page.js';
import { refusal } from './refusals.js';

const DAY = 86400;
const LOG_LENGTH = 9;
const STRANGER = 'A stranger';

let contract; // what build() returned: the deal and its code
let log = [];
let last = null; // the last thing that ran: { fn, result, who, label }
let people = [];
let moves = {}; // each person's buttons

const money = amount => sayMoney(amount, contract.deal.asset);
const now = () => (play.sim.state || play.sim.S).now;

const play = {
  sim: null,
  get needsPrice() {
    return KINDS[contract.deal.kind]?.oracle === 'price';
  },
  note(text, refused) {
    log.unshift({ time: now(), text, refused });
    log.length = Math.min(log.length, LOG_LENGTH);
  },
  done(what) {
    last = what;
    draw();
  },
};

export function newGame(built) {
  contract = built;
  play.sim = simulate(contract.deal);
  log = [];
  resetOracle(play.sim, play.needsPrice);
  play.done(null);
}

function draw() {
  const { deal, code } = contract;
  if (KINDS[deal.kind]) drawKind();
  else drawSimple(deal);
  $('log').innerHTML = log
    .map(
      l =>
        `<li class="${l.refused ? 'no' : ''}"><span>${sayTime(l.time)}</span><span>${escapeHtml(l.text)}</span></li>`,
    )
    .join('');
  drawFlow(deal, play.sim, last, KINDS[deal.kind] ? '' : money(play.sim.total ?? 0n));
  drawOracle(play.sim, play.needsPrice);
  drawTrace(code, last);
}

function sayTime(time) {
  if (!time) return 'Start';
  const days = Math.floor(time / DAY);
  return days ? `Day ${days.toLocaleString('en-US')}` : `Hour ${Math.floor(time / 3600)}`;
}

// ---- the people and the contract between them
const buttonsFor = (name, i) =>
  moves[name]
    ? `<div class="a">${moves[name].map((move, j) => `<button data-a="${i}:${j}">${escapeHtml(move.label)}</button>`).join('')}</div>`
    : '';
const person = (name, i, amount, details) =>
  `<div class="p ${name === STRANGER ? 's' : ''}"><header><b>${escapeHtml(capitalize(name))}</b>${amount}</header>${details}${buttonsFor(name, i)}</div>`;
const theContract = (amount, details) =>
  `<div class="p k"><header><b>The contract</b><i>${amount}</i></header>${details}</div>`;

function groupMoves(list) {
  moves = {};
  for (const move of list) (moves[move.who] ??= []).push(move);
}

function drawClock(jumps, text) {
  const skip = jumps.map(([label, time]) => `<button data-t="${time}">Skip ${label}</button>`).join('');
  const more = last?.label ? '<p><a href="#trace">See what the contract just checked ↓</a></p>' : '';
  $('clock').innerHTML =
    `<b>${sayTime(now())}</b><p>${text}</p><div class="a">${skip}<button data-r>Start over</button></div>${more}`;
}

// The nine bigger kinds describe their own people, buttons and state, so one drawing works for all of them.
function drawKind() {
  const { sim } = play;
  const { S } = sim;
  groupMoves(sim.moves().map(move => ({ ...move, run: () => sim.go(move) })));
  people = [...new Set([...sim.people, ...Object.keys(moves)])];

  const change = (amount, say) => amount && `${amount > 0n ? '+' : '−'}${say(amount < 0n ? -amount : amount)}`;
  const cards = people.map((name, i) => {
    const net = [change(S.net[name], cents2), change(S.netEth[name], about)].filter(Boolean).join(', ');
    const due = [S.owed[name] && cents2(S.owed[name]), S.owedEth[name] && about(S.owedEth[name])].filter(Boolean);
    const holds = name !== STRANGER && sim.holds?.(name);
    const details = [
      holds && `<p>${escapeHtml(holds)}</p>`,
      due.length && `<p>${due.join(' and ')} is ready to take out.</p>`,
    ];
    return person(name, i, `<i>${escapeHtml(net)}</i>`, details.filter(Boolean).join(''));
  });
  const balance = [(S.usd || !S.eth) && cents2(S.usd), S.eth && about(S.eth)].filter(Boolean).join(' + ');
  const box = theContract(sim.holds && S.coins ? '' : balance, `<p>${sim.lines().map(escapeHtml).join('<br>')}</p>`);
  $('who').innerHTML = cards[0] + box + cards.slice(1).join('');
  drawClock(sim.jumps, sim.jumps.length ? 'Skip ahead to see what changes.' : 'This one has no deadlines.');
}

function drawSimple(deal) {
  const { sim } = play;
  const { state } = sim;
  const isSplit = deal.kind === 'split';
  const isProject = deal.kind === 'project';
  groupMoves(movesFor(deal, sim, money));
  if (isSplit) people = deal.shares.map(share => share.to);
  else {
    const deciders = isProject ? [...sim.voters, deal.judge] : [deal.approver];
    people = [...new Set([deal.payer, deal.payee, ...deciders].filter(Boolean)), STRANGER];
  }

  const whole = isSplit ? state.received || 1n : sim.total;
  const bar = amount => `<div class="bar"><span style="--w:${Number((amount * 1000n) / whole) / 10}%"></span></div>`;
  const has = name => {
    if (name === STRANGER) return null;
    if (name === deal.payer) return state.fundedAt === null ? sim.total : state.back;
    return state.paid[name] ?? (isSplit || name === deal.payee ? 0n : null);
  };
  const cards = people.map((name, i) => {
    const amount = has(name);
    const owed = isProject && state.owed[name] ? `<p>${money(state.owed[name])} is ready to take out.</p>` : '';
    return person(
      name,
      i,
      amount === null ? '' : `<i>${money(amount)}</i>`,
      (amount === null ? '' : bar(amount)) + owed,
    );
  });
  const box = theContract(
    money(state.held),
    bar(state.held) + (isSplit ? customerButton(deal) : `<p>${status(deal)}</p>`),
  );
  $('who').innerHTML = isSplit ? box + cards.join('') : cards[0] + box + cards.slice(1).join('');
  drawClock(jumpsFor(deal), clockText(deal));
}

const customerButton = ({ asset }) =>
  asset === 'eth'
    ? '<div class="a"><button data-in="1000000000000000000">A customer pays 1 ETH</button></div>'
    : '<div class="a"><button data-in="1000000000">A customer pays $1,000</button></div>';

function status(deal) {
  if (play.sim.state.fundedAt === null) return 'Empty. Nothing starts until the money is in.';
  if (deal.kind === 'project') return projectStatus(deal);
  if (deal.kind === 'escrow') return 'Holds the money until each step is approved.';
  return `Earned so far: ${money(play.sim.earned())}`;
}
function projectStatus(deal) {
  const { sim } = play;
  const { state } = sim;
  if (state.closed) return 'The judge ended the deal.';
  const stepStatus = i => {
    if (state.released[i] && state.heldPart[i])
      return `paid, with ${money(state.heldPart[i])} held until day ${Math.ceil(state.heldUntil[i] / DAY)}`;
    if (state.released[i]) return 'paid';
    return deal.votes ? `${state.votes[i].length} of ${deal.votes.need} votes` : 'waiting';
  };
  const days = state.extraDays;
  const lines = [
    state.frozenAt !== null && `<b>Stopped.</b> ${escapeHtml(capitalize(deal.judge))} has 30 days to decide.`,
    ...deal.milestones.map((step, i) => `${escapeHtml(capitalize(step.when))}: ${stepStatus(i)}`),
    deal.late && sim.penalty() && `Late penalty now: ${sim.penalty() / 100}%`,
    deal.weather && days && `Bad weather: every deadline is ${days} day${days === 1 ? '' : 's'} later`,
    deal.cost && `${capitalize(deal.cost.thing)} up ${state.rise / 100}%. Some extra is locked up in case it climbs.`,
  ];
  return lines.filter(Boolean).join('<br>');
}

// How far the clock can skip: a day, plus whatever periods this deal has.
function jumpsFor(deal) {
  const jump = duration => [sayDuration(duration), seconds(duration)];
  const oneDay = { n: 1, unit: 'day' };
  if (deal.kind === 'split') return [];
  if (deal.kind === 'escrow') return [jump(oneDay), jump(deal.refundAfter)];
  if (deal.kind === 'installments') return [jump(oneDay), jump(deal.every)];
  if (deal.kind === 'vesting') return [jump({ n: 30, unit: 'day' }), jump({ n: 1, unit: 'year' })];
  const periods = [oneDay, deal.late?.every, deal.hold?.for, deal.late?.after, deal.refundAfter].filter(Boolean);
  const inOrder = periods.sort((a, b) => seconds(a) - seconds(b)).map(jump);
  return [...new Map(inOrder.map(pair => [pair[1], pair])).values()];
}
function clockText(deal) {
  const { sim } = play;
  if (deal.kind === 'split') return 'A split has no clock. Money can come in and go out at any time.';
  if (sim.state.fundedAt === null) return 'The clock on the deal starts when the money goes in.';
  if (!deal.refundAfter) return 'Skip ahead to see what comes due.';
  const end = deal.kind === 'project' ? sim.end() : sim.state.fundedAt + seconds(deal.refundAfter);
  return `Refund date: day ${Math.round(end / DAY).toLocaleString('en-US')}`;
}

// ---- pressing a button
function describe(move, result) {
  const { deal } = contract;
  const who = capitalize(move.who);
  if (result.say) return result.say;
  if (result.vote) return `${who} voted yes. That’s ${result.vote} of ${deal.votes.need}.`;
  if (result.froze) return `${who} stopped the deal. ${capitalize(deal.judge)} has to decide.`;
  if (result.thawed) return 'The judge never answered, so the deal starts again.';
  const amount = money(result.amount);
  if (move.fn === 'rule')
    return `${who} gave ${amount} to ${midSentence(deal.payee)} and ${money(result.rest)} to ${midSentence(deal.payer)}.`;
  const to = result.to && midSentence(result.to);
  if (deal.kind === 'project' && move.fn === 'approve') {
    const parts = [
      `Approved. ${amount} is ready for ${to}.`,
      result.cut && `${money(result.cut)} came off for being late.`,
      result.extra && `That includes ${money(result.extra)} for ${deal.cost.thing}.`,
      result.keep && `${money(result.keep)} is held back.`,
    ];
    return parts.filter(Boolean).join(' ');
  }
  if (result.credit) return `${amount} is ready for ${to} to take out.`;
  return to ? `${amount} went to ${to}.` : `${who} put in ${amount}.`;
}

function press(button) {
  const { t: time, in: sale, a: position } = button.dataset;
  if (time) {
    play.sim.wait(Number(time));
    feedPrice(play.sim, play.needsPrice);
    play.note(button.textContent.replace('Skip', 'Skipped'));
    play.done({ fn: 'wait', result: { ok: true } });
    return `[data-t="${time}"]`;
  }
  if (sale) {
    play.sim.deposit(BigInt(sale));
    play.note(`A customer paid ${money(sale)}.`);
    play.done({ fn: 'in', result: { ok: true } });
    return '[data-in]';
  }
  const [i, j] = position.split(':');
  const move = moves[people[i]][j];
  const result = move.run();
  play.note(result.ok ? describe(move, result) : refusal(result.why), !result.ok);
  play.done({ fn: move.fn, result, who: move.who, label: move.label });
  return `[data-a="${position}"]`;
}

export function startPlay() {
  startOracle(play);
  $('out').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if ('r' in button.dataset) newGame(contract);
    else if (button.dataset.t || button.dataset.in || button.dataset.a) refocus(document.querySelector(press(button)));
  });
}
