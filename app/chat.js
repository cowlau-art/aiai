// The chat. The chatbot proposes a sentence, and build() decides whether it's a deal.
import { setupSwitch } from '../chatbots/switch.js';
import { SCORES } from '../chatbots/scores.js';
import { invented, strangers, swapped } from '../src/guard.js';
import { setup as setupOwnAI, unwrap } from '../src/handoff.js';
import { applyFix, build } from '../src/index.js';
import { SYSTEM } from '../src/prompt.js';
import { $, escapeHtml } from './page.js';

const TALLEST_BOX = 140;
const TURNS_SENT = 6;
const EXAMPLE = 'Pay Ana $500 when the design is approved. Refund me after 30 days.';
const PROMPTS = [
  'pay me $500 if my flight is more than 2 hours late, i’ll pay 25 for it',
  'a client is paying me 2k for a website, half when the design is approved and half when it’s live',
  'ana lends me $1,000 and i leave 1 eth. i pay back 1,100 in 30 days',
  'what is a smart contract?',
];
const HELLO = {
  2019: 'Hello! I can hold a payment until work is done, pay on a schedule, vest shares or split sales. What do you need?',
  2020: 'Hello! Tell me who pays, how much and when. I’ll look for the details in what you write.',
  2022: 'Describe your deal in one message. I won’t remember it afterwards.',
  2023: 'Hi! Tell me about your deal and I’ll write it up.',
  now: 'Hi, I’m aiAI. Tell me who’s paying whom, how much, and what has to happen first. I’ll write the smart contract.',
};
const TRY = [PROMPTS[1], 'pay ana 500 when the logo is done, refund me after 30 days'];

let loadDeal; // puts a deal in the box below the chat and returns what the checker made of it
let chatbot;
let said = []; // everything the person typed
let turns = []; // both sides, for the chatbot's memory
let asked = ''; // the question they're answering
let busy = false;
let hasDeal = false; // true once the deal in the box belongs to this conversation
let ownAI = null; // the name of their own AI, while they're using one
let showProgress = () => {};

export const usingDealInBox = () => (hasDeal = true);

function bubble(className, html) {
  const element = document.createElement('div');
  element.className = className;
  element.innerHTML = html;
  $('talk').append(element);
  $('talk').scrollTop = $('talk').scrollHeight;
  return element;
}
// Buttons inside a bubble. Each is [label, what it does, value].
const buttons = list =>
  `<div class="fx">${list.map(([label, action, value]) => `<button type="button" data-${action}="${escapeHtml(value)}">${escapeHtml(label)}</button>`).join('')}</div>`;

function greet() {
  const { id } = chatbot.version;
  bubble('ai', HELLO[id] + buttons((id === 'now' ? PROMPTS : TRY).map(prompt => [prompt, 'say', prompt])));
}

// Things in a valid deal that the person should double-check.
function warnings(deal, issues) {
  const heard = said.join(' ');
  const people = strangers(deal, heard);
  const numbers = invented(deal, heard).map(n => n.toLocaleString('en-US'));
  return [
    people.length && `You didn’t mention ${people.join(' or ')}. Check who’s in this deal.`,
    swapped(deal, heard) && 'This deal has you in it, and you didn’t mention yourself. Check the names.',
    numbers.length && `You didn’t say ${numbers.join(' or ')}. Check it’s what you meant.`,
    ...issues.filter(issue => issue.level === 'assumed').map(issue => issue.text),
  ].filter(Boolean);
}

// Shows what the checker made of a deal: a contract, a refusal or a question.
function present(deal, lead) {
  const { ok, issues, readback } = loadDeal(deal);
  const errors = issues.filter(issue => issue.level === 'error');
  const question = issues.find(issue => issue.level === 'question');
  asked = '';
  if (ok) {
    ownAI = null;
    const notes = warnings(deal, issues).map(note => `<small>${escapeHtml(note)}</small>`);
    const links = buttons([
      ['Read the terms', 'go', '#terms'],
      ['Play it through', 'go', '.play'],
      ['See the code', 'go', '.code'],
    ]);
    const intro = lead ? escapeHtml(lead) : 'Your smart contract is written.';
    bubble('ai ok', `${intro}<q>${escapeHtml(readback)}</q>${notes.join('')}${links}`);
  } else if (errors.length) {
    const complaint = `aiAI’s checker refused it: ${errors.map(e => e.text).join(' ')} Use the exact wording from the instructions, and give me the whole deal again.`;
    const advice = ownAI
      ? `Send that back to ${escapeHtml(ownAI)} and it can fix it.${buttons([['Copy that', 'tell', complaint]])}`
      : 'Try saying it another way.';
    bubble('ai er', `The checker won’t accept that yet: ${escapeHtml(errors[0].text)} ${advice}`);
  } else if (question) {
    asked = question.text;
    const fixes = buttons(question.fixes.map(fix => [fix.label, 'fix2', fix.append]));
    bubble('ai', `${lead ? escapeHtml(lead) + ' ' : ''}<b>${escapeHtml(question.text)}</b>${fixes}`);
  }
}

async function askChatbot(text) {
  const waiting = bubble('ai dots', '<i></i><i></i><i></i>');
  showProgress = (done, all) => {
    waiting.className = 'ai';
    waiting.textContent = `Downloading the ${chatbot.version.id} model: ${Math.round(done / 1e6)} of ${Math.round(all / 1e6)} MB`;
  };
  try {
    return await chatbot.say(text, { deal: hasDeal ? $('deal').value : '', asked, history: turns.slice(-TURNS_SENT) });
  } catch (error) {
    return { error: error.message === 'Failed to fetch' ? 'I can’t reach the AI right now.' : error.message };
  } finally {
    waiting.remove();
  }
}

async function send(typed) {
  const text = ownAI ? unwrap(typed) : typed.trim();
  if (!text || busy) return;
  busy = true;
  const button = $('ask').querySelector('button');
  button.disabled = true;
  bubble('me', escapeHtml(text));
  said.push(text);
  turns.push({ who: 'person', text });
  $('msg').value = '';
  fitBox();

  // An exact deal needs no AI, unless they're trying out an old version.
  const exact = build(text);
  const refused = exact.issues.some(issue => issue.level === 'error');
  if (exact.deal && (ownAI || (chatbot.version.id === 'now' && !refused))) {
    hasDeal = true;
    present(text);
  } else {
    const { deal, reply, error } = await askChatbot(text);
    if (reply) turns.push({ who: 'you', text: reply });
    if (error) bubble('ai er', `${escapeHtml(error)} You can still write an exact deal, like “${EXAMPLE}”`);
    else if (deal) {
      hasDeal = true;
      present(deal, reply);
    } else bubble('ai', escapeHtml(reply));
  }
  busy = false;
  button.disabled = false;
}

function fitBox() {
  const box = $('msg');
  box.style.height = 'auto';
  box.style.height = box.scrollHeight + 4 + 'px';
  box.style.overflowY = box.scrollHeight > TALLEST_BOX ? 'auto' : 'hidden';
}

async function copyComplaint(button) {
  const text = button.dataset.tell;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = text;
  }
}

// An accepted deal can still be the wrong deal, so the comparison says what's off about it, or asks.
function judge(deal, message) {
  const { ok, issues } = build(deal);
  if (!ok) {
    const problem = issues.find(i => i.level === 'error') || issues.find(i => i.level === 'question');
    return { ok, text: `The checker says: ${problem?.text ?? 'this isn’t a deal.'}` };
  }
  const odd = [...strangers(deal, message), ...invented(deal, message).map(String)];
  if (swapped(deal, message)) odd.push('you');
  if (odd.length) return { ok: false, text: `It’s a valid contract, but you never mentioned ${odd.join(' or ')}.` };
  return { ok, text: 'It’s a valid contract. Is it the deal you meant?' };
}

function changeVersion(version) {
  chatbot.restart((done, all) => showProgress(done, all));
  hasDeal = false;
  asked = '';
  ownAI = null;
  turns = [];
  said = [];
  $('own').hidden = version.id !== 'now';
  $('talk').innerHTML = '';
  greet();
}

function openedOwnAI(name, copied) {
  ownAI = name || 'your AI';
  let intro;
  if (name)
    intro = `${name} is open in a new tab. ${copied ? 'If its box is empty, paste. The prompt is already copied.' : ''}`;
  else if (copied) intro = 'Copied. Paste it into any AI you like.';
  else intro = 'Your browser didn’t let me copy that. Try one of the other buttons.';
  bubble(
    'ai',
    `${intro} When it gives you the finished deal, <b>paste it here</b> and I’ll check it and write the contract.`,
  );
  $('msg').value = '';
  $('msg').placeholder = 'Paste the finished deal here';
}

export function startChat(load) {
  loadDeal = load;
  chatbot = setupSwitch({
    bar: $('years'),
    about: $('era'),
    compare: $('versus'),
    scores: SCORES,
    lastMessage: () => $('msg').value.trim() || said.at(-1) || PROMPTS[1],
    check: judge,
    onChange: changeVersion,
  });
  setupOwnAI({
    box: $('own'),
    system: SYSTEM,
    state: () => ({ message: $('msg').value.trim() || said.at(-1) || '', deal: hasDeal ? $('deal').value : '' }),
    onOpen: openedOwnAI,
  });

  $('msg').oninput = fitBox;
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
    const { say, go, tell, fix2: fix } = button.dataset;
    if (tell) copyComplaint(button);
    else if (say) send(say);
    else if (go) document.querySelector(go).scrollIntoView();
    else if (fix) {
      bubble('me', escapeHtml(button.textContent));
      said.push(button.textContent);
      present(applyFix($('deal').value, { append: fix }));
    }
  };
  greet();
}
