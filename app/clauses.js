// "Now bring in the lawyers": buttons that add or drop one clause at a time, for a payment that waits for approval.
import { restate, seconds } from '../src/index.js';
import { $, refocus } from './page.js';

// Each clause has a label and a function that writes a sensible version of it for the deal on screen.
const CLAUSES = {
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

const NAMES = Object.keys(CLAUSES);
const waitsForApproval = deal => deal.kind === 'escrow' || deal.kind === 'project';

export function drawClauses({ ok, deal, code }) {
  const show = ok && waitsForApproval(deal);
  $('more').hidden = !show;
  if (!show) return;
  const conditions = (code.match(/require\(|\bif \(/g) || []).length;
  const buttons = NAMES.map(
    name =>
      `<button data-x="${name}" aria-pressed="${!!deal[name]}">${deal[name] ? '✓' : '+'} ${CLAUSES[name][0]}</button>`,
  );
  const hasAll = NAMES.every(name => deal[name]);
  $('more').innerHTML = `<h3 class="ex3">Now bring in the lawyers</h3>
    <p>Real contracts pile up conditions. Add one and watch the contract grow.</p>
    <div class="ex">${buttons.join('')}<button data-x="all">${hasAll ? 'Back to simple' : 'Add everything'}</button></div>
    <p class="cnt" aria-live="polite"><b>${code.split('\n').length}</b> lines of code, <b>${conditions}</b> conditions</p>`;
}

function toggle(original, which) {
  const deal = { ...original };
  const add = name => (deal[name] ??= CLAUSES[name][1](deal));
  const drop = name => delete deal[name];
  if (which !== 'all') (deal[which] ? drop : add)(which);
  else NAMES.forEach(NAMES.every(name => deal[name]) ? drop : add);
  if (deal.votes) delete deal.approver;
  else deal.approver ??= deal.payer;
  deal.kind = NAMES.some(name => deal[name]) ? 'project' : 'escrow';
  return restate(deal);
}

export function startClauses(currentDeal, loadDeal) {
  $('more').onclick = event => {
    const which = event.target.closest('[data-x]')?.dataset.x;
    if (!which) return;
    loadDeal(toggle(currentDeal(), which));
    refocus(document.querySelector(`[data-x="${which}"]`));
  };
}
