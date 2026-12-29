// Puts the page together. The box called "The exact deal" is the center: the chat, the examples and the clause buttons
// all write into it, and the term sheet, the game and the code are drawn from what build() makes of it.
import { startCalculator } from './app/calculator.js';
import { startChat, usingDealInBox } from './app/chat.js';
import { drawClauses, startClauses } from './app/clauses.js';
import { drawCode, showFunction, startCode } from './app/code.js';
import { $, escapeHtml } from './app/page.js';
import { newGame, startPlay } from './app/play.js';
import { startUses } from './app/uses.js';
import { applyFix, build } from './src/index.js';
import { SCENARIOS, SIMPLE } from './src/scenarios.js';
import { sheet, wire } from './src/terms.js';

let contract; // what build() made of the deal in the box
const drawSheet = wire($('sheet'), { get: () => sheet(contract.deal), show: showFunction });

function read() {
  const text = $('deal').value;
  contract = build(text);
  markScenario(text);
  drawHighlights(text, contract.spans);
  drawNotes(contract);
  drawClauses(contract);
  $('out').classList.toggle('off', !contract.ok);
  $('out').inert = !contract.ok;
  if (contract.ok) {
    newGame(contract);
    drawCode(contract.code);
    drawSheet();
  }
  return contract;
}
function loadDeal(text) {
  $('deal').value = text;
  return read();
}

// Colors each part of the sentence the checker understood. The colors sit in a copy of the text behind the box.
function drawHighlights(text, spans) {
  let html = '';
  let at = 0;
  for (const { start, end, type } of spans) {
    if (start < at) continue;
    html += `${escapeHtml(text.slice(at, start))}<span class="${type}">${escapeHtml(text.slice(start, end))}</span>`;
    at = end;
  }
  $('ink').innerHTML = html + escapeHtml(text.slice(at)) + '\u200b';
}

const LEVELS = ['error', 'question', 'assumed'];
function drawNotes({ ok, readback, issues }) {
  const notes = issues
    .filter(issue => ok || issue.level !== 'assumed')
    .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level))
    .map(({ level, text, fixes }) => {
      const buttons = fixes?.map(
        fix => `<button data-fix="${escapeHtml(fix.append)}">${escapeHtml(fix.label)}</button>`,
      );
      return `<div class="n ${level}">${escapeHtml(text)}${buttons ? `<div class="fx">${buttons.join('')}</div>` : ''}</div>`;
    });
  const summary = ok ? `<p class="rb"><small>What I understood</small>${escapeHtml(readback)}</p>` : '';
  $('notes').innerHTML = summary + notes.join('');
}

function markScenario(text) {
  for (const button of document.querySelectorAll('#shelf [data-s]')) {
    if (SCENARIOS[button.dataset.s].text === text) button.setAttribute('aria-pressed', 'true');
    else button.removeAttribute('aria-pressed');
  }
}

function startExamples() {
  $('ex').innerHTML = SIMPLE.map(([name], i) => `<button data-e="${i}">${name}</button>`).join('');
  $('ex').onclick = event => {
    const button = event.target.closest('[data-e]');
    if (button) loadDeal(SIMPLE[button.dataset.e][1]);
  };
  $('shelf').innerHTML = SCENARIOS.map(
    ({ cat, link, name, why }, i) =>
      `<button data-s="${i}"><small>${cat}${link ? '<em>Chainlink</em>' : ''}</small><b>${name}</b><span>${why}</span></button>`,
  ).join('');
  $('shelf').onclick = event => {
    const button = event.target.closest('[data-s]');
    if (!button) return;
    usingDealInBox();
    loadDeal(SCENARIOS[button.dataset.s].text);
    $('deal').scrollIntoView({ block: 'center' });
  };
}

// Offers "Add it to my device" where the browser supports it.
function startInstall() {
  let prompt;
  addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    prompt = event;
    $('install').hidden = false;
  });
  $('install').onclick = () => {
    prompt?.prompt();
    $('install').hidden = true;
  };
}

$('deal').oninput = read;
$('notes').onclick = event => {
  const button = event.target.closest('[data-fix]');
  if (!button) return;
  loadDeal(applyFix($('deal').value, { append: button.dataset.fix }));
  $('deal').focus();
};
startExamples();
startClauses(() => contract.deal, loadDeal);
startUses(loadDeal);
startCalculator();
startCode();
startPlay();
loadDeal(SIMPLE[0][1]);
startChat(loadDeal);
startInstall();
