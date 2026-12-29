// "Try to fool Chainlink": energy/contracts/ChainlinkFeed.sol with nodes that lie and a source that makes mistakes, and a
// button that reads a real feed from a test blockchain.
import { $, DOLLAR, choice, onChoice, setOutput } from '../page.js';
import { DAY, HOUR, agree, chainlinkFeed, clock, feed } from '../model.js';
import { NODES, quorum } from '../../src/oracle.js';

const TRUE_PRICE = 45n;
const WRONG_PRICE = 450n; // what CAISO publishes when it makes a mistake
const LIE = 300n;
const SERIES = 1;
const PRICED_HOUR = 1000; // any hour will do
const WAIT_DAYS = 7;

function draw() {
  const liars = Number($('lie').value);
  const source = choice('src'); // ok, or a mistake that's corrected "soon" or "late"
  const published = source === 'ok' ? TRUE_PRICE : WRONG_PRICE;
  setOutput('lie', liars);
  $('fnodes').innerHTML = Array.from({ length: NODES }, (_, i) =>
    i >= NODES - liars ? `<i class="lie">$${LIE}</i>` : `<i class="">$${published}</i>`,
  ).join('');

  const time = clock(PRICED_HOUR + 1);
  const contract = chainlinkFeed(time, feed(time), {
    owner: 'us',
    series: SERIES,
    wait: WAIT_DAYS * DAY,
    lowest: -500n * DOLLAR,
    highest: 5000n * DOLLAR,
  });
  const goToDay = day => {
    time.t = (PRICED_HOUR + 1) * HOUR + day * DAY;
  };
  // Every node looks up the price. If enough of them match, it's sent to the contract. Returns what was sent, or null.
  const report = price => {
    const sent = agree([...Array(NODES - liars).fill(price), ...Array(liars).fill(LIE)]);
    if (sent !== null) contract.onReport('forwarder', 'us', PRICED_HOUR, time.t, [sent * DOLLAR]);
    return sent;
  };

  const events = []; // when, what happened, and whether it went wrong
  const first = report(published);
  events.push(['That evening', firstReport(first, liars), first !== TRUE_PRICE]);
  if (source === 'soon') {
    goToDay(1);
    const corrected = report(TRUE_PRICE);
    events.push(['One day later', correction(corrected), corrected !== TRUE_PRICE]);
  }
  goToDay(WAIT_DAYS);
  const reading = contract.read(SERIES, PRICED_HOUR);
  const final = reading.ok ? reading.value / DOLLAR : null;
  events.push([
    'Seven days later',
    reading.ok
      ? `The price is final at $${final}. Contracts pay on it.`
      : 'There’s still no price. Contracts wait, or skip the hour if the deal says so.',
    final !== TRUE_PRICE,
  ]);
  if (source === 'late')
    events.push([
      'Two weeks later',
      `CAISO corrects it.${reading.ok ? ' It’s too late, because the money has moved.' : ''}`,
      true,
    ]);
  $('fpath').innerHTML = events
    .map(([when, what, isBad]) => `<li class="${isBad ? 'no' : ''}"><span>${when}</span><span>${what}</span></li>`)
    .join('');
  $('feedSay').innerHTML = lesson({ final, liars, source });
}

function firstReport(sent, liars) {
  const honest = NODES - liars;
  if (sent === null)
    return `Only ${Math.max(honest, liars)} match, and it takes ${quorum(NODES)}. The network sends nothing.`;
  const who = sent === LIE ? 'The liars' : `${honest} nodes`;
  return `${who} match on $${sent}. The network signs it, and the contract saves it. It can still change for a week.`;
}
function correction(sent) {
  if (sent === null) return 'CAISO corrects it, but the network still can’t agree.';
  return sent === TRUE_PRICE
    ? 'CAISO corrects it. The network sends $45, and the contract replaces the old price.'
    : 'CAISO corrects it, but the liars still outvote everyone.';
}
function lesson({ final, liars, source }) {
  if (final === null) return 'Too many nodes disagree, so nothing goes out. No price is safer than a wrong one.';
  if (final === LIE)
    return '<b>You fooled it.</b> Five of seven working together can set any price. A real network makes that expensive by using many independent companies.';
  if (final === WRONG_PRICE)
    return `<b>You fooled it${liars ? '' : ' without a single liar'}.</b> ${liars ? 'The honest nodes' : 'Every node'} faithfully reported a wrong number. Chainlink proves what was published. It can’t know what should have been.`;
  if (source === 'soon')
    return 'The mistake was caught in time. That’s what the seven-day wait is for: CAISO has three business days to correct a day-ahead price.';
  if (liars) return `${liars === 1 ? 'One liar changes' : 'Two liars change'} nothing. Try more.`;
  return 'Everyone agrees. Now make some nodes lie, or let CAISO make a mistake.';
}

$('lie').oninput = draw;
onChoice('src', draw);
draw();

// ---- PowerIndex on the Sepolia test network, asked directly
const POWERINDEX = '0x215BffcdbAD4B09bdF2Dc63c375E6DeE81fEb907';
// A call to commitments(index, "SE3", date), without the date at the end.
const COMMITMENTS_CALL =
  '0x73f621a8341ecdc4cbe19322cfce42e6308271880ed45d6b121043c7c9cbb0a73cda5362288103db2c19f37bd04b4a05f3c0e43ae5a380496d3d900b515ae8caba83934000000000000000000000000000000000000000000000000000000000';
const DATES = [20260326, 20260327, 20260328, 20260329];

async function readPowerIndex() {
  const calls = DATES.map(date => ({
    jsonrpc: '2.0',
    id: date,
    method: 'eth_call',
    params: [{ to: POWERINDEX, data: COMMITMENTS_CALL + date.toString(16).padStart(8, '0') }, 'latest'],
  }));
  const response = await fetch('https://ethereum-sepolia-rpc.publicnode.com', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(calls),
  });
  const answers = await response.json();
  return DATES.map(date => {
    // The answer is (hash, value, reporter, when it was reported), 32 bytes each.
    const hex = answers.find(({ id }) => id === date).result.slice(2);
    const word = i => BigInt('0x' + hex.slice(i * 64, i * 64 + 64));
    const isPublished = word(3) !== 0n;
    return { date, euros: isPublished ? Number(BigInt.asIntN(256, word(1))) / 1e6 : null };
  });
}

$('pi').onclick = async () => {
  $('pi').disabled = true;
  $('piOut').textContent = 'Asking…';
  try {
    const rows = (await readPowerIndex()).map(({ date, euros }) => {
      const price = euros === null ? 'nothing published' : `€${euros.toFixed(2)} per MWh`;
      return `<tr><td>March ${date % 100}, 2026</td><td class="number">${price}</td></tr>`;
    });
    $('piOut').innerHTML =
      `<table><tbody>${rows.join('')}</tbody></table><p>Stockholm’s average price for each day. It stopped after March 28, which is its own lesson: a feed is only as good as whoever keeps it running.</p>`;
  } catch {
    $('piOut').textContent = 'The test blockchain didn’t answer. Try again in a minute.';
  }
  $('pi').disabled = false;
};
