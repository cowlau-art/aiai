// The Chainlink panel, for deals that need something from outside. Seven pretend nodes, which you can make lie.
import { NODES, fact, livePrice, price } from '../src/oracle.js';
import { $, escapeHtml, refocus } from './page.js';
import { refusal } from './refusals.js';

const START = { liars: 0, wrongSource: false, quiet: false, last: null };
const network = { ...START, eth: 1500 };
const dollars = (n, digits = 0) =>
  '$' + n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: 2 });

export function resetOracle(sim, needsPrice) {
  Object.assign(network, START);
  feedPrice(sim, needsPrice);
}
// Sends the contract a fresh price, unless the network has gone quiet.
export function feedPrice(sim, needsPrice) {
  if (!needsPrice || network.quiet) return;
  network.last = price(network.eth, network);
  sim.feed(BigInt(Math.round(network.last.value * 1e8)));
}

function priceMessage() {
  const { last, quiet, liars } = network;
  if (!last) return 'No price yet.';
  if (quiet) return 'The network has gone quiet. The contract refuses a price older than three hours.';
  let effect = '';
  if (liars > NODES / 2) effect = ' Most of the nodes are lying, so the price is wrong and the contract believes it.';
  else if (liars) effect = ` ${liars === 1 ? 'One liar doesn’t' : liars + ' liars don’t'} change it.`;
  return `The middle answer wins: <b>${dollars(last.value, 2)}</b>${effect}`;
}
const factMessage = () =>
  network.last?.text ??
  'The contract can’t look anything up. Tell the nodes what happened, and see if it gets through.';

function node(i, needsPrice) {
  const { last } = network;
  if (!last) return '<i class="no"></i>';
  const says = last.says[i];
  const agrees = says === last.value;
  const className = last.lied[i] ? 'lie' : !agrees && !needsPrice ? 'no' : '';
  const shown = needsPrice ? Math.round(says).toLocaleString('en-US') : agrees ? '✓' : '✕';
  return `<i class="${className}">${shown}</i>`;
}

export function drawOracle(sim, needsPrice) {
  const { facts } = sim;
  $('oracle').hidden = !(needsPrice || facts);
  if ($('oracle').hidden) return;
  sim.refresh?.();
  const nodes = Array.from({ length: NODES }, (_, i) => node(i, needsPrice)).join('');
  const controls = needsPrice
    ? `<label>Price of ETH <output>${dollars(network.eth)}</output><input id="ethp" type="range" min="200" max="8000" step="50" value="${network.eth}"></label><div class="a"><button data-live>Use the real price now</button></div>`
    : `<p><b>What happened out there?</b></p><div class="a">${facts.map((f, i) => `<button data-f="${i}">${escapeHtml(f.label)}</button>`).join('')}</div>`;
  const trouble = needsPrice ? 'The network stops answering' : 'The website they all read is wrong';
  const troubled = needsPrice ? network.quiet : network.wrongSource;
  $('oracle').innerHTML = `<div class="or1"><h3>Chainlink</h3>
      <p>${needsPrice ? 'Seven nodes each give the price of ETH.' : 'Seven nodes each look it up. Five have to match.'}</p>
      <div class="nodes">${nodes}</div>
      <p class="told" aria-live="polite">${needsPrice ? priceMessage() : factMessage()}</p></div>
    <div class="or2">${controls}
      <label>Nodes that lie <output>${network.liars}</output><input id="liars" type="range" min="0" max="${NODES}" value="${network.liars}"></label>
      <label class="ck"><input id="odd" type="checkbox" ${troubled ? 'checked' : ''}> ${trouble}</label></div>`;
}

// Asks the nodes about one fact and passes their answer to the contract. Returns what happened, for the log.
function report(sim, question) {
  const [key, value] = question.args;
  const truth = question.quiet ? 'arrived' : value;
  const lie = question.quiet ? 'not there' : question.lie;
  const answer = fact(truth, lie, network);
  network.last = answer;
  if (answer.value === null) {
    answer.text = 'The nodes don’t agree, so nothing is sent. The contract keeps waiting.';
    return { note: 'Chainlink’s nodes didn’t agree. Nothing was sent.', refused: true };
  }
  if (question.quiet && answer.value !== 'arrived') {
    answer.text = 'The nodes agree it hasn’t arrived, so there’s nothing to send.';
    return { note: 'Chainlink says it hasn’t arrived.', refused: true };
  }

  const args = [key, question.quiet ? value : answer.value];
  const result = sim.onReport ? sim.onReport('Chainlink', ...args) : sim.go({ who: 'Chainlink', fn: 'onReport', args });
  const said = question.quiet ? answer.value : sim.tell([key, answer.value]);
  let warning = '';
  if (answer.value !== truth) {
    warning = network.wrongSource
      ? ' <strong>It’s wrong.</strong> Every honest node read the same bad website, and nothing here can catch that. That’s why big deals add a judge.'
      : ' <strong>It’s a lie.</strong> With this many bad nodes, the contract can’t tell.';
  }
  const agreeing = answer.says.filter(says => says === answer.value).length;
  answer.text = `${agreeing} of ${NODES} say <b>${escapeHtml(said)}</b>, so it goes to the contract.${warning}`;
  return {
    note: result.ok ? result.say : refusal(result.why),
    refused: !result.ok,
    last: { fn: 'onReport', result, who: 'Chainlink', label: said },
  };
}

async function useLivePrice(button, sim, note) {
  button.disabled = true;
  button.textContent = 'Asking Chainlink…';
  try {
    const live = await livePrice();
    network.eth = Math.round(live.price * 100) / 100;
    network.quiet = false;
    feedPrice(sim, true);
    const updated = new Date(live.at * 1000).toLocaleString('en-US', {
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    note(`Chainlink’s real feed on the Sepolia test network says ${dollars(live.price)}. It was updated ${updated}.`);
  } catch {
    note('Couldn’t reach the test network. Try again in a moment.', true);
  }
}

// `play` is the game around the panel: { sim, needsPrice, note(text, refused), done(last) }.
export function startOracle(play) {
  const panel = $('oracle');
  panel.oninput = ({ target }) => {
    if (target.id === 'ethp') network.eth = Number(target.value);
    else if (target.id === 'liars') network.liars = Number(target.value);
    else return;
    target.previousElementSibling.textContent = target.id === 'ethp' ? dollars(network.eth) : target.value;
  };
  panel.onchange = ({ target }) => {
    const { sim, needsPrice } = play;
    if (target.id === 'odd') network[needsPrice ? 'quiet' : 'wrongSource'] = target.checked;
    if (!needsPrice) network.last = null;
    feedPrice(sim, needsPrice);
    play.done(null);
    refocus($(target.id));
  };
  panel.onclick = async event => {
    const button = event.target.closest('button');
    if (!button) return;
    if ('live' in button.dataset) {
      await useLivePrice(button, play.sim, play.note);
      play.done(null);
      return;
    }
    const { note, refused, last = null } = report(play.sim, play.sim.facts[button.dataset.f]);
    play.note(note, refused);
    play.done(last);
    refocus(document.querySelector(`[data-f="${button.dataset.f}"]`));
  };
}
