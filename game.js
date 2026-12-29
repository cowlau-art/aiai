// The playable demo. Every payment and every refusal here comes from the same rules engine as the contracts:
// each level is a sentence that goes through build() and simulate(), not a scripted cartoon.
import { DAY, build, sayMoney, simulate } from './src/index.js';

const reducedMotion = matchMedia('(prefers-reduced-motion:reduce)').matches;
const game = document.getElementById('game');
const $ = selector => game.querySelector(selector);
const $$ = selector => [...game.querySelectorAll(selector)];
const DOLLAR = 1_000_000n; // amounts are in millionths of a dollar
const usd = amount => sayMoney(amount, 'usd');
const nap = ms => new Promise(resolve => setTimeout(resolve, reducedMotion ? 0 : ms));

// ---- drawing: five original characters and a safe
const LOOKS = {
  Ana: { skin: '#ffb48a', hair: '#7a2f1c', hairShape: 'M12 34Q10 8 40 8T68 34L62 26Q40 18 18 26Z' },
  Ben: { skin: '#e8a878', hair: '#0d2440', hairShape: 'M14 24Q18 8 40 9T66 24L60 20H20Z' },
  Cara: { skin: '#c98a5e', hair: '#4b36b8', hairShape: 'M8 44Q4 6 40 6T72 44L64 46Q66 24 40 22T16 46Z' },
  Dev: { skin: '#f0c49c', hair: '#1763c6', hairShape: 'M16 22L22 8 32 14 40 5 48 14 58 8 64 22Z' },
  Thief: { skin: '#d9dee6', hair: '#111', hairShape: 'M10 26Q14 4 40 4T70 26Z' },
};
const MOUTHS = { happy: 'M30 53Q40 63 50 53', flat: 'M31 56H49', sad: 'M30 59Q40 50 50 59' };
const EYES = '<circle cx="30" cy="41" r="3.6" fill="#0d2440"/><circle cx="50" cy="41" r="3.6" fill="#0d2440"/>';
const MASK =
  '<rect x="13" y="33" width="54" height="14" fill="#111"/><circle cx="30" cy="40" r="4" fill="#fff"/><circle cx="50" cy="40" r="4" fill="#fff"/>';
const SAFE =
  '<svg viewBox="0 0 160 140" aria-hidden="true"><path d="M26 128v10M134 128v10" stroke="#0d2440" stroke-width="12"/><rect x="6" y="6" width="148" height="124" rx="16" fill="#0d2440"/><rect x="18" y="18" width="124" height="100" rx="8" fill="#ffe552"/><g class="dial"><circle cx="80" cy="68" r="30" fill="#fff" stroke="#0d2440" stroke-width="7"/><path d="M80 44v48M56 68h48" stroke="#0d2440" stroke-width="7" stroke-linecap="round"/></g><path d="M128 48v40" stroke="#0d2440" stroke-width="8" stroke-linecap="round"/></svg>';

function face(name, mood = 'flat') {
  const { skin, hair, hairShape } = LOOKS[name];
  return [
    '<svg viewBox="0 0 80 80" aria-hidden="true">',
    `<rect x="13" y="14" width="54" height="58" rx="22" fill="${skin}"/>`,
    `<path d="${hairShape}" fill="${hair}"/>`,
    name === 'Thief' ? MASK : EYES,
    `<path d="${MOUTHS[mood]}" fill="none" stroke="#0d2440" stroke-width="3.5" stroke-linecap="round"/>`,
    '</svg>',
  ].join('');
}

// Puts people on both sides of the safe. people: { name, label, mood, money, onLeft }
function setStage(people, hasContract = true) {
  const card = ({ name, label = name, mood, money }) => {
    const wallet = money === undefined ? '' : `<i>${usd(money)}</i>`;
    return `<div class="gw" data-w="${name}"><span class="gf">${face(name, mood)}</span><b>${label}</b>${wallet}<em></em></div>`;
  };
  const side = members => `<div class="gs">${members.map(card).join('')}</div>`;
  const contract = hasContract
    ? `<div class="gv" data-w="safe"><span class="gsafe">${SAFE}</span><b>The contract</b><i>$0</i></div>`
    : '<div class="gv gone"></div>';
  $('.stage').innerHTML =
    side(people.filter(person => person.onLeft)) +
    contract +
    side(people.filter(person => !person.onLeft)) +
    '<span class="day">Day 0</span>';
}
const onStage = name => $(`[data-w="${name}"]`);
// The player can switch levels while something is still moving, so whoever these are about may have left the stage.
const setCash = (name, amount) => {
  const wallet = onStage(name)?.querySelector('i');
  if (wallet) wallet.textContent = usd(amount);
};
const setMood = (name, mood) => {
  const head = onStage(name)?.querySelector('.gf');
  if (head) head.innerHTML = face(name, mood);
};
const setSpeech = (name, text) => {
  const bubble = onStage(name)?.querySelector('em');
  if (!bubble) return;
  bubble.textContent = text;
  bubble.className = text ? 'on' : '';
};
const setCorner = text => {
  $('.day').textContent = text;
};

async function flyCoins(from, to, count) {
  if (reducedMotion || !onStage(from) || !onStage(to)) return;
  const stage = $('.stage');
  const origin = stage.getBoundingClientRect();
  const COIN_RADIUS = 11;
  const centerOf = name => {
    const box = onStage(name).querySelector('svg').getBoundingClientRect();
    return [box.x - origin.x + box.width / 2 - COIN_RADIUS, box.y - origin.y + box.height / 2 - COIN_RADIUS];
  };
  const [startX, startY] = centerOf(from);
  const [endX, endY] = centerOf(to);
  const flyOne = async i => {
    const coin = document.createElement('span');
    coin.className = 'coin';
    coin.textContent = '$';
    stage.append(coin);
    const top = Math.min(startY, endY) - 46 - (i % 3) * 14; // coins take slightly different arcs
    const path = [
      { transform: `translate(${startX}px,${startY}px) scale(.6)` },
      { transform: `translate(${(startX + endX) / 2}px,${top}px) scale(1.15)`, offset: 0.5 },
      { transform: `translate(${endX}px,${endY}px) scale(.6)` },
    ];
    await coin.animate(path, { duration: 620, delay: i * 70, easing: 'ease-in-out', fill: 'both' }).finished;
    coin.remove();
  };
  await Promise.all(Array.from({ length: count }, (_, i) => flyOne(i)));
}
function shakeSafe() {
  if (reducedMotion) return;
  const frames = [0, -9, 9, -7, 7, -3, 0].map(x => ({ transform: `translateX(${x}px)` }));
  $('.gsafe')?.animate(frames, { duration: 380 });
}
function spinDial() {
  if (reducedMotion) return;
  const frames = [{ transform: 'rotate(0)' }, { transform: 'rotate(180deg)' }];
  $('.dial')?.animate(frames, { duration: 500, easing: 'ease-in-out' });
}
async function passDays(from, to) {
  const steps = reducedMotion ? 1 : Math.min(30, to - from);
  for (let i = 1; i <= steps; i++) {
    setCorner('Day ' + Math.round(from + ((to - from) * i) / steps));
    await nap(38);
  }
}

// ---- running a level
// Each start gets a number. When a newer one begins, the older level stops at its next checkRun().
let currentRun = 0;
class LevelLeft extends Error {}
const checkRun = run => {
  if (run !== currentRun) throw new LevelLeft();
};

// Shows some text and its buttons, [label, answer], and waits for a press.
function tell(text, buttons = [], extraHtml = '') {
  const buttonHtml = buttons.map(([label], i) => `<button data-i="${i}">${label}</button>`).join('');
  $('.say').innerHTML = `<p>${text}</p>${extraHtml}<div class="gb">${buttonHtml}</div>`;
  return new Promise(resolve => {
    const elements = $$('.gb button');
    elements.forEach((element, i) => {
      element.onclick = () => {
        for (const button of elements) button.disabled = true;
        resolve(buttons[i][1]);
      };
    });
  });
}
const AGAIN = [['Play it again']];

// ---- level 1: the freelancer
// What Ana was paid in each ending, once the player has found it.
const endings = {
  handshake: { name: 'A handshake', paid: null },
  client: { name: 'A contract, and the client approves', paid: null },
  neutral: { name: 'A contract, and someone neutral approves', paid: null },
};
function endingList() {
  const rows = Object.values(endings).map(({ name, paid }) =>
    paid === null
      ? `<li class=""><span>${name}</span><b>?</b></li>`
      : `<li class="got"><span>${name}</span><b>${usd(paid)}</b></li>`,
  );
  return `<ul class="ends">${rows.join('')}</ul>`;
}

async function freelancer(run) {
  const people = [
    { name: 'Ben', label: 'Ben, the client', mood: 'happy', onLeft: true },
    { name: 'Ana', label: 'You', mood: 'happy', money: 0n },
  ];
  setStage(people, false);
  const useContract = await tell(
    'You’re a web designer. Ben wants a site for <b>$2,000</b>. You’ve never worked with him. How do you start?',
    [
      ['Shake on it', false],
      ['Put the money in a contract first', true],
    ],
  );
  checkRun(run);
  if (!useContract) return handshake(run);

  const approver = await tell(
    'Good call. Ben pays before you start, and the contract holds it. <b>Who decides the work is done?</b>',
    [
      ['Ben does', 'Ben'],
      ['Cara, a designer you both trust', 'Cara'],
    ],
  );
  checkRun(run);
  const { deal, readback } = build(
    `Ben pays Ana $500 when the wireframes are approved, then $1,500 when the site is live. ${approver} approves. Refund Ben after 90 days.`,
  );
  const sim = simulate(deal);
  if (approver === 'Cara') people.splice(1, 0, { name: 'Cara', label: 'Cara, approves', mood: 'flat', onLeft: true });
  setStage(people);
  await tell(`The deal, in full:<q>${readback}</q>`, [['Ben puts in the money']]);
  checkRun(run);
  sim.fund('Ben');
  await flyCoins('Ben', 'safe', 9);
  spinDial();
  setCash('safe', sim.state.held);
  await tell(
    'All $2,000 is locked in. You can see it. Ben can’t take it back early, and you can’t take it before the work is approved.',
    [['Deliver the wireframes']],
  );
  checkRun(run);

  await passDays(0, 12);
  sim.wait(12 * DAY);
  const { amount } = sim.approve(approver, 0);
  setSpeech(approver, 'Approved');
  spinDial();
  await flyCoins('safe', 'Ana', 4);
  setCash('safe', sim.state.held);
  setCash('Ana', sim.state.paid.Ana);
  await tell(`${approver} approves. <b>${usd(amount)}</b> lands in your wallet the same minute. No invoice.`, [
    ['Deliver the site'],
  ]);
  checkRun(run);

  await passDays(12, 33);
  sim.wait(21 * DAY);
  setSpeech(approver, '');
  benGoesQuiet();
  if (approver === 'Cara') await caraDecides(run, sim);
  else await benDecides(run, sim);
}

function benGoesQuiet() {
  setSpeech('Ben', '…');
  onStage('Ben')?.classList.add('ghost');
  setMood('Ana', 'flat');
}

async function handshake(run) {
  await tell('He seems nice. You start with the wireframes.', [['Deliver the wireframes']]);
  checkRun(run);
  await passDays(0, 12);
  await flyCoins('Ben', 'Ana', 3);
  setCash('Ana', 500n * DOLLAR);
  setSpeech('Ben', 'Great!');
  await tell('He pays $500. So far, so good. Three weeks later the site is finished.', [['Deliver the site']]);
  checkRun(run);
  await passDays(12, 33);
  benGoesQuiet();
  await tell('No reply. You send the invoice again.', [['Wait'], ['Send another email']]);
  checkRun(run);
  await passDays(33, 90);
  setMood('Ana', 'sad');
  setSpeech('Ben', '');
  endings.handshake.paid = 500n * DOLLAR;
  await tell(
    'Day 90. Ben has your website. You have <b>$500 of the $2,000</b>, and nobody is holding the rest.',
    AGAIN,
    endingList(),
  );
}

async function caraDecides(run, sim) {
  await tell('Ben goes quiet. Last time that was the end of it.', [['Ask Cara to look at the site']]);
  checkRun(run);
  const { amount } = sim.approve('Cara', 1);
  setMood('Cara', 'happy');
  setSpeech('Cara', 'Looks great');
  spinDial();
  await flyCoins('safe', 'Ana', 9);
  setCash('safe', sim.state.held);
  setCash('Ana', sim.state.paid.Ana);
  setMood('Ana', 'happy');
  setSpeech('Ana', 'Paid!');
  endings.neutral.paid = sim.state.paid.Ana;
  await tell(
    `Cara approves it. <b>${usd(amount)}</b> is yours, and Ben never had to answer an email. You made the full <b>${usd(sim.state.paid.Ana)}</b> in 33 days.`,
    AGAIN,
    endingList(),
  );
}

async function benDecides(run, sim) {
  const triesAlone = await tell('Ben goes quiet. He’s the only one who can approve, so the money sits there.', [
    ['Wait for Ben', false],
    ['Try to approve it yourself', true],
  ]);
  checkRun(run);
  if (triesAlone) {
    sim.approve('Ana', 1); // refused, like any other stranger
    shakeSafe();
    await tell('<b class="no">Refused. Only Ben can approve.</b> Those were the terms.', [['Wait for Ben']]);
    checkRun(run);
  }
  await passDays(33, 90);
  sim.wait(57 * DAY);
  const { amount } = sim.refund('Ben');
  onStage('Ben')?.classList.remove('ghost');
  await flyCoins('safe', 'Ben', 9);
  setCash('safe', sim.state.held);
  setMood('Ana', 'sad');
  endings.client.paid = sim.state.paid.Ana;
  await tell(
    `Day 90, the refund date. <b>${usd(amount)} goes back to Ben.</b> The contract did exactly what you agreed to. The terms were the problem: don’t let the payer be the only judge.`,
    AGAIN,
    endingList(),
  );
}

// ---- level 2: the band
async function band(run) {
  const GOAL = 1500n * DOLLAR;
  const JOBS = [
    ['Sell a T-shirt, $30', 30n * DOLLAR],
    ['Song gets streamed, $4', 4n * DOLLAR],
    ['Play a show, $600', 600n * DOLLAR],
    ['Sell a poster, $15', 15n * DOLLAR],
  ];
  const { deal, readback } = build('Split every sale 50% to Ana, 30% to Ben and 20% to Cara.');
  const sim = simulate(deal);
  setStage([
    { name: 'Ana', label: 'Ana, sings', money: 0n },
    { name: 'Ben', label: 'Ben, drums', money: 0n },
    { name: 'Cara', label: 'Cara, art', money: 0n },
  ]);
  setCorner('$0 of $1,500');
  $('.stage').classList.add('band');
  let message = `Three friends, one band, no manager. The deal:<q>${readback}</q>Earn <b>$1,500</b> and watch where it goes.`;
  while (sim.state.received < GOAL) {
    const income = await tell(message, JOBS);
    checkRun(run);
    sim.deposit(income);
    setCash('safe', sim.state.held);
    spinDial();
    await nap(220);
    const [ana, ben, cara] = deal.shares.map((_, i) => usd(sim.release(i).amount));
    await Promise.all(deal.shares.map(({ to, share }) => flyCoins('safe', to, Math.max(1, Math.round(share / 1200)))));
    setCash('safe', sim.state.held);
    for (const { to } of deal.shares) setCash(to, sim.state.paid[to]);
    setCorner(`${usd(sim.state.received)} of $1,500`);
    message = `${usd(income)} came in. Ana got ${ana}, Ben ${ben}, Cara ${cara}. Nobody had to ask.`;
  }
  for (const { to } of deal.shares) setMood(to, 'happy');
  await tell(
    `<b>${usd(sim.state.received)} earned, every cent split on the spot.</b> No spreadsheet, no “I’ll send it Friday”, and no friend holding everyone else’s money.`,
    AGAIN,
  );
}

// ---- level 3: the break-in
async function heist(run) {
  const { deal } = build(
    'Ben pays Ana $500 when the wireframes are approved, then $1,500 when the site is live. Cara approves. Refund Ben after 90 days.',
  );
  const funded = () => {
    const sim = simulate(deal);
    sim.fund('Ben');
    return sim;
  };
  const sim = funded();
  const ATTACKS = [
    {
      name: 'Approve it as a stranger',
      attempt: () => sim.approve('Thief', 1),
      lesson: 'Only Cara can approve.',
    },
    {
      name: 'Pretend to be Ben and take a refund early',
      attempt: () => sim.refund('Ben'),
      lesson: 'Even Ben can’t have a refund before day 90.',
    },
    {
      name: 'Have the payee approve herself',
      attempt: () => sim.approve('Ana', 1),
      lesson: 'Ana doesn’t get to judge her own work.',
    },
    {
      name: 'Get one step paid twice',
      attempt: () => {
        const other = funded();
        other.approve('Cara', 0);
        return other.approve('Cara', 0);
      },
      lesson: 'Each step pays once.',
    },
    {
      name: 'Approve after the deadline',
      attempt: () => {
        const other = funded();
        other.wait(91 * DAY);
        return other.approve('Cara', 0);
      },
      lesson: 'After day 90 the money can only go back to Ben.',
    },
    {
      name: 'Invent a third payment',
      attempt: () => sim.approve('Cara', 2),
      lesson: 'There are only two steps in this deal.',
    },
  ];
  setStage([{ name: 'Thief', label: 'You', mood: 'happy', money: 0n, onLeft: true }]);
  setCash('safe', sim.state.held);
  setCorner('6 ways in');
  let message = 'There’s <b>$2,000</b> in this contract and none of it is yours. Steal it.';
  let left = ATTACKS;
  while (left.length) {
    const attack = await tell(
      message,
      left.map(option => [option.name, option]),
    );
    checkRun(run);
    left = left.filter(option => option !== attack);
    const result = attack.attempt();
    shakeSafe();
    await nap(300);
    setMood('Thief', left.length > 2 ? 'flat' : 'sad');
    setCorner(left.length ? `${left.length} ${left.length === 1 ? 'way' : 'ways'} left` : 'Held');
    message = result.ok ? 'It worked. That’s a bug, please report it.' : `<b class="no">Refused.</b> ${attack.lesson}`;
  }
  await tell(
    `${message}<br><b>Six tries, $0 stolen.</b> These are the real rules, not a script. To be fair, other people’s contracts have lost money to bugs, and this one hasn’t been audited. Test before you trust it.`,
    [['Try again']],
  );
}

// ---- level 4: the co-founder. This one is a slider, so it doesn't wait for a button.
function founder() {
  const MONTHS = 48;
  const { deal, readback } = build('Vest $48,000 to Dev over 4 years with a 1 year cliff. I can cancel anytime.');
  setStage([
    { name: 'Ana', label: 'You', money: 0n, onLeft: true },
    { name: 'Dev', label: 'Dev, co-founder', mood: 'happy', money: 0n },
  ]);
  tell(
    `You bring in a co-founder and promise him <b>$48,000</b> of the company’s money. Then he quits. When?<q>${readback}</q>`,
    [],
    `<label class="sl"><input type="range" min="0" max="${MONTHS}" value="8" aria-label="Month Dev quits"><span></span></label>`,
  );
  const slider = $('.sl input');
  const label = $('.sl span');
  const note = document.createElement('p');
  note.className = 'nt';
  $('.say').append(note);

  const show = () => {
    const month = Number(slider.value);
    const stays = month === MONTHS;
    const sim = simulate(deal);
    sim.fund('You');
    sim.wait(Math.round((month / MONTHS) * 4 * 365) * DAY);
    const earned = sim.earned();
    sim.cancel('You');
    if (earned) sim.claim('Dev');
    // Whole dollars that still add up to $48,000.
    const devGets = (earned / DOLLAR) * DOLLAR;
    const youGet = ((sim.state.back + DOLLAR - 1n) / DOLLAR) * DOLLAR;

    label.textContent = stays ? 'He stays all 4 years' : `He quits in month ${month}`;
    setCash('safe', sim.state.held);
    setCash('Dev', devGets);
    setCash('Ana', youGet);
    setCorner(`Month ${month}`);
    setMood('Dev', earned ? 'happy' : 'sad');
    setMood('Ana', stays ? 'happy' : 'flat');
    if (month < 12)
      note.innerHTML =
        'He leaves before the first year is up, so he gets <b>nothing</b> and all $48,000 comes back to you.';
    else if (stays) note.innerHTML = 'He earned all of it. The contract is empty and you’re even.';
    else
      note.innerHTML = `He keeps the <b>${usd(devGets)}</b> he earned. The other <b>${usd(youGet)}</b> comes back to you. No lawyers, no argument.`;
  };
  slider.oninput = show;
  show();
}

const LEVELS = [
  { name: 'The freelancer', play: freelancer },
  { name: 'The band', play: band },
  { name: 'The break-in', play: heist },
  { name: 'The co-founder', play: founder, once: true },
];
async function start(index) {
  const run = ++currentRun;
  const { play, once } = LEVELS[index];
  $$('.tabs button').forEach((tab, i) => tab.setAttribute('aria-pressed', i === index));
  $('.stage').classList.remove('band');
  try {
    do await play(run);
    while (!once && run === currentRun);
  } catch (error) {
    if (!(error instanceof LevelLeft)) throw error;
  }
}
$('.tabs').innerHTML = LEVELS.map(
  ({ name }, i) => `<button data-l="${i}" aria-pressed="${i === 0}"><small>Level ${i + 1}</small>${name}</button>`,
).join('');
$('.tabs').onclick = event => {
  const tab = event.target.closest('[data-l]');
  if (tab) start(Number(tab.dataset.l));
};
start(0);
