// "Inside the contract": the path the money takes, and every line that ran for the last button pressed.
import { KINDS } from '../src/kinds.js';
import { sayDuration } from '../src/index.js';
import { trace } from '../src/trace.js';
import { $, capitalize, escapeHtml, midSentence } from './page.js';

// One box in the diagram: a title, a note, and whether the last action went through it or was refused there.
const box = ({ title, note, lit, refused }) =>
  `<li class="${lit ? 'lit' : refused ? 'no' : ''}"><b>${escapeHtml(title)}</b><span>${escapeHtml(note)}</span></li>`;
const verb = (who, word) => `${capitalize(who)} ${word}${who === 'You' ? '' : 's'}`;

// The bigger kinds list their own boxes. `when` is the function name, or names, that light a box up.
function stepsOfKind(steps, last) {
  return steps.map(([title, note, when]) => {
    const names = typeof when === 'function' ? last && when(last.result) : when;
    const here = !!last && [names || []].flat().includes(last.fn);
    return { title, note, lit: here && last.result.ok, refused: here && !last.result.ok };
  });
}

function stepsOf(deal, last, total) {
  const ok = last?.result.ok;
  const did = (...names) => names.includes(last?.fn);
  const step = (title, note, ...names) => ({ title, note, lit: did(...names) && ok, refused: did(...names) && !ok });

  if (deal.kind === 'split') {
    const shares = deal.shares.filter(share => share.bps).map(share => share.bps / 100 + '%');
    const main = [
      { title: 'A sale comes in', note: 'any amount', lit: did('in') },
      { title: 'The contract splits it', note: shares.join(' / ') || 'by share', lit: did('in', 'release') },
      step('Each person collects', 'whenever they like', 'release'),
    ];
    return { main, other: [] };
  }

  const main = [step('Money goes in', total, 'fund')];
  const other = [];
  if (!deal.milestones) {
    main.push({ title: 'Time passes', note: 'the contract counts it', lit: did('wait') });
    main.push(step(verb(deal.payee, 'collect'), 'what’s been earned', 'claim'));
    if (deal.cancel) other.push(step(verb(deal.payer, 'cancel'), 'the rest goes back', 'cancel'));
    return { main, other };
  }

  const paidOut = did('approve') && ok && !last.result.vote;
  const { votes, late, hold, weather, cost, judge } = deal;
  const approval = votes ? `${votes.need} of ${votes.who.length} vote yes` : verb(deal.approver, 'approve');
  main.push(step(approval, 'a person has to say it’s done', 'approve'));
  if (late)
    main.push({
      title: 'Late?',
      note: `minus ${late.rate / 100}% a ${late.every.unit}`,
      lit: paidOut && last.result.cut > 0n,
    });
  if (hold)
    main.push({
      title: 'Hold some back',
      note: `${hold.part / 100}% for ${sayDuration(hold.for)}`,
      lit: paidOut && last.result.keep > 0n,
    });
  main.push({
    title: `${capitalize(deal.payee)} ${deal.payee === 'You' ? 'get' : 'gets'} paid`,
    note: deal.kind === 'project' ? 'ready to take out any time' : 'by itself',
    lit: paidOut,
  });
  other.push(step('Refund date passes', `${midSentence(deal.payer)} can take back the rest`, 'refund'));
  if (weather || cost) {
    const effects = [weather && 'weather moves the dates', cost && `${cost.thing} changes the price`];
    other.push(step('Chainlink reports', effects.filter(Boolean).join(', '), 'onReport'));
  }
  if (judge) other.push(step('Someone argues', `${midSentence(judge)} decides`, 'freeze', 'rule'));
  return { main, other };
}

export function drawFlow(deal, sim, last, total) {
  const { main, other } = KINDS[deal.kind]
    ? { main: stepsOfKind(sim.flow, last), other: stepsOfKind(sim.side, last) }
    : stepsOf(deal, last, total);
  const branches = `<ul aria-label="Other ways it can go"><li class="or">or</li>${other.map(box).join('')}</ul>`;
  $('flow').innerHTML = `<ol>${main.map(box).join('')}</ol>${other.length ? branches : ''}`;
}

const MARKS = { yes: '✓', nope: '–', no: '✕', wait: '…', skipped: '' };
function ending({ result, who }) {
  if (!result.ok) return 'Refused. Nothing changed, and no money moved.';
  if (result.vote) return 'The vote counts. It isn’t enough yet, so no money moves.';
  if (who === 'Chainlink') return 'Every check passed, so the contract wrote it down and acted on it.';
  return 'Every check passed, so the contract did it. Nobody had to be asked.';
}

export function drawTrace(code, last) {
  const lines = last && trace(code, last.fn, last.result);
  if (!lines) {
    $('trace').innerHTML =
      '<p>Press any button above. You’ll see every check the contract runs, in order, on the real line of code.</p>';
    return;
  }
  const rows = lines.map((line, i) => {
    const mark = line.check ? MARKS[line.state] : line.state === 'yes' ? '→' : '';
    return `<li class="${line.state}" style="--i:${i}"><i>${mark}</i><span>${escapeHtml(line.text)}</span><code><small>${line.line}</small>${escapeHtml(line.code)}</code></li>`;
  });
  const { who, label, result } = last;
  $('trace').innerHTML =
    `<p><b>${escapeHtml(capitalize(who))}</b> ${who === 'Chainlink' ? 'reported' : 'pressed'} “${escapeHtml(label)}”</p>` +
    `<ol>${rows.join('')}</ol><p class="end ${result.ok ? '' : 'no'}" style="--i:${rows.length}">${ending(last)}</p>`;
}
