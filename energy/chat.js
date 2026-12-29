// The chat about the deal. The AI proposes exact sentences, and parse() decides if they make a deal.
import { invented } from '../src/guard.js';
import { setup, unwrap } from '../src/handoff.js';
import { ENERGY } from '../src/prompt.js';
import { sayWhole } from '../src/shared.js';
import { clausesIn, parse, restate } from './agreement.js';
import { $, escape } from './page.js';

let page; // { getDeal, setDeal }, from trade.js
const said = ['100 12 40 4000000 3 2000000']; // everything the person said, and the numbers in the first deal
let asked = ''; // the question the person is answering, if any
let draft = ''; // a deal that still has questions open
let isBusy = false;
let ownAi = null; // the name of the person's own AI, once they use it

function addBubble(className, html) {
  const bubble = document.createElement('div');
  bubble.className = className;
  bubble.innerHTML = html;
  $('talk').append(bubble);
  $('talk').scrollTop = $('talk').scrollHeight;
  return bubble;
}
// Buttons under a message. The action is one of the data attributes that the click handler below looks for.
const chips = list =>
  `<div class="fx">${list.map(([label, action, value]) => `<button type="button" data-${action}="${escape(value)}">${escape(label)}</button>`).join('')}</div>`;

// Shows what the checker made of a sentence, and puts it in the contract if it's a whole deal.
function present(text, reply) {
  const result = parse(text);
  const error = result.issues.find(issue => issue.level === 'error');
  asked = '';
  if (result.ok) {
    draft = '';
    const before = restate(page.getDeal());
    page.setDeal(result.deal);
    showAccepted(before, invented(text, said.join(' ')), reply);
  } else if (error) {
    addBubble('ai er', `The checker won’t accept that yet: ${escape(error.text)} Try saying it another way.`);
  } else {
    const [question] = result.issues;
    draft = text;
    asked = question.text;
    addBubble(
      'ai',
      `${reply ? escape(reply) + ' ' : ''}<b>${escape(question.text)}</b>${chips(question.fixes.map(fix => [fix.label, 'fix', fix.append]))}`,
    );
  }
}
function showAccepted(before, madeUp, reply) {
  const deal = page.getDeal();
  const changes = clausesIn(deal)
    .map(({ id, say }) => say(deal[id]))
    .filter(sentence => !before.includes(sentence));
  const quote = changes.length ? `<q>${escape(changes.join(' '))}</q>` : '';
  const warning = madeUp.length
    ? `<small>You didn’t say ${madeUp.map(number => sayWhole(Math.round(number))).join(' or ')}. Check it’s what you meant.</small>`
    : '';
  const links = chips([
    ['Read the terms', 'go', '#terms'],
    ['Watch it run', 'go', '#run'],
    ['See the code', 'go', '#live'],
  ]);
  addBubble('ai ok', `${escape(reply || 'It’s in the contract.')}${quote}${warning}${links}`);
}

async function askAi(message) {
  try {
    const response = await fetch('/api/aiai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ about: 'energy', message, deal: draft || restate(page.getDeal()), asked }),
    });
    const answer = await response.json();
    return response.ok || answer.error ? answer : { error: 'Something went wrong.' };
  } catch {
    return { error: 'I can’t reach the AI right now.' };
  }
}

async function send(input) {
  const text = ownAi ? unwrap(input) : input.trim();
  if (!text || isBusy) return;
  const sendButton = $('ask').querySelector('button');
  isBusy = true;
  sendButton.disabled = true;
  addBubble('me', escape(text));
  said.push(text);
  $('msg').value = '';
  fitMessageBox();

  // Exact sentences don't need the AI. One clause by itself changes the deal that's already there.
  const exact = parse(text);
  const isExact = exact.deal && Object.keys(exact.deal).length && exact.issues.every(({ level }) => level !== 'error');
  if (isExact) {
    present('size' in exact.deal ? text : restate({ ...page.getDeal(), ...exact.deal }));
  } else {
    const dots = addBubble('ai dots', '<i></i><i></i><i></i>');
    const answer = await askAi(text);
    dots.remove();
    const current = restate(page.getDeal());
    const isNew = answer.deal && ![current, current.replace(/’/g, "'")].includes(answer.deal);
    if (answer.error) addBubble('ai er', `${escape(answer.error)} The switches beside this chat still work.`);
    else if (isNew) present(answer.deal, answer.reply);
    else addBubble('ai', escape(answer.reply || 'That’s already in the deal.'));
  }
  isBusy = false;
  sendButton.disabled = false;
}

function fitMessageBox() {
  const box = $('msg');
  box.style.height = 'auto';
  box.style.height = box.scrollHeight + 4 + 'px';
}
const SUGGESTIONS = [
  'keep my price between 30 and 50 bucks',
  'the farm has to make 60,000 mwh a month or pay me 20 bucks for every one it’s short, max 1 million',
  'what if there’s a storm?',
  'solar instead, for 6 months',
];

export function startChat(callbacks) {
  page = callbacks;
  $('msg').oninput = fitMessageBox;
  $('msg').onkeydown = event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    send($('msg').value);
  };
  $('ask').onsubmit = event => {
    event.preventDefault();
    send($('msg').value);
  };
  $('talk').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { say: sentence, go: target, fix } = button.dataset;
    if (sentence) send(sentence);
    else if (target) document.querySelector(target).scrollIntoView();
    else if (fix) {
      addBubble('me', escape(button.textContent));
      said.push(button.textContent, fix);
      present(draft + fix);
    }
  };
  setup({
    box: $('own'),
    system: ENERGY,
    state: () => ({ message: $('msg').value.trim() || said.at(-1), deal: restate(page.getDeal()) }),
    onOpen(name, isCopied) {
      ownAi = name || 'your AI';
      let opened = isCopied
        ? 'Copied. Paste it into any AI you like.'
        : 'Your browser didn’t let me copy that. Try one of the other buttons.';
      if (name)
        opened = `${name} is open in a new tab. ${isCopied ? 'If its box is empty, paste. The prompt is already copied.' : ''}`;
      addBubble(
        'ai',
        `${opened} When it gives you the finished deal, <b>paste it here</b> and I’ll put it in the contract.`,
      );
      $('msg').value = '';
      $('msg').placeholder = 'Paste the finished deal here';
    },
  });

  addBubble(
    'ai',
    `Hi, I’m aiAI. I’ve started you off with a simple deal: 100 MW of wind for a year at $40. Tell me what to change, and I’ll rewrite the contract.${chips(SUGGESTIONS.map(text => [text, 'say', text]))}`,
  );
}
