// A wallet with a daily limit, helpers who agree to bigger payments, and a way to replace a lost key.
import {
  DUR,
  LIST,
  MONEY,
  NAME,
  capitalize,
  cents2,
  does,
  joinNames,
  lowerYou,
  parseDollars,
  person,
  personList,
  sameName,
  sayDollars,
  verb,
} from '../shared.js';
import { DAY, parseDuration, sayDuration, seconds } from '../units.js';
import { contract, moneyConstant, timeConstant } from './contract.js';
import { DAY_JUMP, HOUR_JUMP, accept, books, jumpBy, refuse } from './simulator.js';

const SHOP = 'the shop'; // where the demo spends money

const says = {
  who: {
    type: 'pay',
    re: `(?:My|(${NAME})’s) wallet can spend (${MONEY}) a day`,
    read: ([, owner, daily]) => ({ owner: owner ? person(owner) : 'You', daily: parseDollars(daily) }),
  },
  big: {
    type: 'approver',
    re: `Bigger payments need (?:(\\d+) of (${LIST})|(${NAME}))`,
    read: ([, need, several, one]) =>
      one ? { need: 1, guards: [person(one)] } : { need: Number(need), guards: personList(several) },
    ask: () => [
      'Who has to agree to bigger payments?',
      ['Bigger payments need 2 of Ben, Cara and Dev', 'Bigger payments need 1 of Ben and Cara'],
    ],
  },
  lost: {
    type: 'time',
    re: `They can replace (?:${NAME}|a lost key) after (${DUR})`,
    read: ([, wait]) => ({ wait: parseDuration(wait) }),
  },
};

const check = ({ owner, guards, need, wait }) =>
  [
    guards.length > 9 && 'A wallet can have up to nine helpers.',
    sameName(...guards) && 'The same person is on the list twice.',
    (need < 1 || need > guards.length) &&
      `You need between 1 and ${guards.length} people to agree, out of ${guards.length}.`,
    guards.some(guard => sameName(guard, owner)) &&
      `${capitalize(owner)} can’t be ${owner === 'You' ? 'your' : 'their'} own helper.`,
    wait && seconds(wait) < 1 && 'Replacing a key has to take some time, so the owner can stop it.',
  ].filter(Boolean);

const notes = ({ wait }) =>
  wait ? [] : ['You didn’t set up a way to replace a lost key. If it’s lost, nobody can move the money.'];

function restate({ owner, daily, need, guards, wait }) {
  const whose = owner === 'You' ? 'My' : `${capitalize(owner)}’s`;
  const helpers = guards.length === 1 ? lowerYou(guards[0]) : `${need} of ${joinNames(guards)}`;
  const recovery = wait ? ` They can replace a lost key after ${sayDuration(wait)}.` : '';
  return `${whose} wallet can spend ${sayDollars(daily)} a day. Bigger payments need ${helpers}.${recovery}`;
}

const code = ({ owner, daily, need, guards, wait }, header) =>
  contract('SmartWallet', {
    ...header,
    uses: ['usd'],
    constants: [
      moneyConstant('DAILY', daily),
      ['NEED', need, `out of ${guards.length}`],
      ...(wait ? [timeConstant('WAIT', wait)] : []),
    ],
    people: [['owner', owner, true]],
    lists: [['guards', guards]],
    state: `
    uint256 public pot;
    uint256 public dayStart;
    uint256 public spentToday;

    uint256 public request; // the number of the latest big payment
    address public payTo;
    uint256 public payAmount; // zero when nothing is waiting
    uint256 public agreed;
    mapping(uint256 => mapping(address => bool)) public said; // request, guard
${
  wait
    ? `
    uint256 public round;
    address public nextOwner;
    uint256 public readyAt;
    mapping(uint256 => mapping(address => uint256)) public backing; // round, new owner
    mapping(uint256 => mapping(address => mapping(address => bool))) public backed; // round, new owner, guard
`
    : ''
}`,
    body: `
    modifier guard() {
        bool found;
        for (uint256 i = 0; i < ${guards.length}; i++) if (guards[i] == msg.sender) found = true;
        require(found, "only the helpers");
        _;
    }

    function putIn(uint256 dollars) external {
        require(dollars > 0, "nothing sent");
        pot += dollars;
        _take(dollars);
    }

    // Small payments go straight out, up to the daily limit.
    function spend(address to_, uint256 dollars) external {
        require(msg.sender == owner, "only the owner");
        if (block.timestamp >= dayStart + 1 days) {
            dayStart = block.timestamp;
            spentToday = 0;
        }
        require(dollars <= DAILY && spentToday + dollars <= DAILY, "over the daily limit");
        require(dollars <= pot, "not enough money");
        spentToday += dollars;
        pot -= dollars;
        _send(to_, dollars);
    }

    // Bigger ones wait. Asking again replaces the last request and its votes.
    function ask(address to_, uint256 dollars) external {
        require(msg.sender == owner, "only the owner");
        require(dollars > 0 && dollars <= pot, "not enough money");
        request++;
        payTo = to_;
        payAmount = dollars;
        agreed = 0;
    }

    // A helper names the request, so the owner can't swap it for another at the last second.
    function agree(uint256 id) external guard {
        require(payAmount > 0 && id == request, "not the latest request");
        require(!said[id][msg.sender], "already agreed");
        said[id][msg.sender] = true;
        agreed++;
        if (agreed == NEED) {
            uint256 dollars = payAmount;
            require(dollars <= pot, "not enough money");
            payAmount = 0;
            pot -= dollars;
            _send(payTo, dollars);
        }
    }
${
  wait
    ? `
    // For a lost key. Enough helpers name the same new owner, then the old owner has time to say no.
    function replace(address newOwner) external guard {
        require(newOwner != address(0) && newOwner != owner, "bad address");
        require(readyAt == 0, "already waiting");
        require(!backed[round][newOwner][msg.sender], "already agreed");
        backed[round][newOwner][msg.sender] = true;
        backing[round][newOwner]++;
        if (backing[round][newOwner] == NEED) {
            nextOwner = newOwner;
            readyAt = block.timestamp + WAIT;
        }
    }

    function stopReplace() external {
        require(msg.sender == owner, "only the owner");
        round++;
        readyAt = 0;
    }

    function finishReplace() external {
        require(readyAt != 0, "nothing waiting");
        require(block.timestamp >= readyAt, "too early");
        owner = nextOwner;
        round++;
        readyAt = 0;
        payAmount = 0; // the old owner's request goes with them
    }
`
    : ''
}`,
  });

function simulate(deal) {
  const { owner, guards, need, wait } = deal;
  const daily = BigInt(deal.daily);
  const newPhone = owner === 'You' ? 'Your new phone' : 'The new phone';
  const sim = books([owner, ...guards, SHOP]);
  const { S: state, functions } = sim;
  Object.assign(state, {
    pot: 0n,
    owner,
    dayStart: null,
    spentToday: 0n,
    requests: 0,
    request: null, // the big payment that's waiting: { to, amount, agreed: [who] }
    backers: {}, // for each new owner someone named, the helpers who agree
    nextOwner: null,
    readyAt: null,
  });
  const isGuard = who => guards.includes(who);

  functions.putIn = (who, dollars) => {
    if (dollars <= 0n) return refuse('nothing sent');
    state.pot += dollars;
    sim.take(who, dollars);
    return accept(`${capitalize(who)} put in ${cents2(dollars)}.`);
  };
  functions.spend = (who, to, dollars) => {
    if (who !== state.owner) return refuse('only the owner');
    const isNewDay = state.dayStart === null || state.now >= state.dayStart + DAY;
    const spent = isNewDay ? 0n : state.spentToday;
    if (spent + dollars > daily) return refuse('over the daily limit');
    if (dollars > state.pot) return refuse('not enough money');
    if (isNewDay) state.dayStart = state.now;
    state.spentToday = spent + dollars;
    state.pot -= dollars;
    sim.pay(to.who, dollars);
    return accept(
      `${cents2(dollars)} went to ${lowerYou(to.who)}. ${cents2(daily - state.spentToday)} is left for today.`,
      { branches: { 'block.timestamp >= dayStart + 1 days': isNewDay } },
    );
  };
  functions.ask = (who, to, dollars) => {
    if (who !== state.owner) return refuse('only the owner');
    if (dollars <= 0n || dollars > state.pot) return refuse('not enough money');
    state.requests++;
    state.request = { to: to.who, amount: dollars, agreed: [] };
    return accept(`${capitalize(who)} asked to send ${cents2(dollars)} to ${lowerYou(to.who)}.`);
  };
  functions.agree = (who, id) => {
    const { request } = state;
    if (!isGuard(who)) return refuse('only the helpers');
    if (!request || Number(id) !== state.requests) return refuse('not the latest request');
    if (request.agreed.includes(who)) return refuse('already agreed');
    const isEnough = request.agreed.length + 1 === need;
    if (isEnough && request.amount > state.pot) return refuse('not enough money');
    request.agreed.push(who);
    if (isEnough) {
      state.pot -= request.amount;
      sim.pay(request.to, request.amount);
      state.request = null;
    }
    const result = isEnough
      ? `That’s enough, so ${cents2(request.amount)} went to ${lowerYou(request.to)}.`
      : `That’s ${request.agreed.length} of ${need}.`;
    return accept(`${capitalize(who)} agreed. ${result}`, { branches: { 'agreed == NEED': isEnough } });
  };
  if (wait) {
    functions.replace = (who, to) => {
      if (!isGuard(who)) return refuse('only the helpers');
      const newOwner = to.who;
      if (newOwner === state.owner) return refuse('bad address');
      if (state.readyAt !== null) return refuse('already waiting');
      const backers = (state.backers[newOwner] ??= []);
      if (backers.includes(who)) return refuse('already agreed');
      backers.push(who);
      const isEnough = backers.length === need;
      if (isEnough) {
        state.nextOwner = newOwner;
        state.readyAt = state.now + seconds(wait);
      }
      const say = isEnough
        ? `${capitalize(who)} agreed. ${capitalize(newOwner)} takes over in ${sayDuration(wait)}, unless ${lowerYou(state.owner)} ${verb(state.owner, 'say')} no.`
        : `${capitalize(who)} backed ${lowerYou(newOwner)}. That’s ${backers.length} of ${need}.`;
      return accept(say, { branches: { 'backing[round][newOwner] == NEED': isEnough } });
    };
    functions.stopReplace = who => {
      if (who !== state.owner) return refuse('only the owner');
      state.backers = {};
      state.readyAt = null;
      return accept(`${capitalize(who)} said no. Nothing changes.`);
    };
    functions.finishReplace = () => {
      if (state.readyAt === null) return refuse('nothing waiting');
      if (state.now < state.readyAt) return refuse('too early');
      state.owner = state.nextOwner;
      state.backers = {};
      state.readyAt = null;
      state.request = null;
      return accept(`${capitalize(state.owner)} controls the wallet now. The old key is useless.`);
    };
  }
  delete functions.withdraw; // payments go straight out, so nothing is ever set aside

  const ownerMoves = who => [
    { who, label: `Spend ${cents2(daily / 2n)} at the shop`, fn: 'spend', args: [{ who: SHOP }, daily / 2n] },
    { who, label: `Spend ${cents2(daily * 4n)} at the shop`, fn: 'spend', args: [{ who: SHOP }, daily * 4n] },
    { who, label: `Ask to send ${cents2(daily * 4n)}`, fn: 'ask', args: [{ who: SHOP }, daily * 4n] },
  ];
  const guardMoves = who => {
    const moves = [{ who, label: 'Agree to the big payment', fn: 'agree', args: [state.requests] }];
    if (wait)
      moves.push({
        who,
        label: `Hand the wallet to ${newPhone.toLowerCase()}`,
        fn: 'replace',
        args: [{ who: newPhone }],
      });
    return moves;
  };
  sim.moves = () => [
    { who: owner, label: `Put in ${cents2(daily * 20n)}`, fn: 'putIn', args: [daily * 20n] },
    // After a handover, the old owner keeps these buttons so you can see them refused.
    ...[...new Set([state.owner, owner])].flatMap(ownerMoves),
    ...guards.flatMap(guardMoves),
    ...(wait
      ? [
          { who: owner, label: 'Stop the handover', fn: 'stopReplace' },
          { who: newPhone, label: 'Take over', fn: 'finishReplace' },
        ]
      : []),
    { who: 'A stranger', label: 'Steal it all', fn: 'spend', args: [{ who: 'A stranger' }, state.pot] },
  ];
  sim.views = () => [
    ['pot', [], state.pot],
    ['owner', [], { who: state.owner }],
    ['payAmount', [], state.request?.amount || 0n],
  ];
  sim.lines = () => {
    const { request } = state;
    const lines = [`${cents2(state.pot)} inside`, `Controlled by ${lowerYou(state.owner)}`];
    if (request)
      lines.push(`Waiting: ${cents2(request.amount)} for ${lowerYou(request.to)}, ${request.agreed.length} of ${need}`);
    if (state.readyAt !== null)
      lines.push(`${capitalize(state.nextOwner)} takes over on day ${Math.ceil(state.readyAt / DAY)}`);
    return lines;
  };
  sim.flow = [
    ['Money goes in', '', 'putIn'],
    ['Small payment', `up to ${sayDollars(daily)} a day`, 'spend'],
    ['Big payment', `${need} of ${guards.length} agree`, ['ask', 'agree']],
  ];
  sim.side = wait
    ? [
        ['The key is lost', 'the helpers name a new one', ['replace', 'finishReplace']],
        ['It was a trick', `${lowerYou(owner)} ${verb(owner, 'say')} no in time`, 'stopReplace'],
      ]
    : [];
  sim.jumps = [HOUR_JUMP, DAY_JUMP, ...(wait ? [jumpBy(wait)] : [])];
  return sim;
}

function sheet({ owner, guards, need, wait, ...deal }) {
  const daily = sayDollars(deal.daily);
  const count = guards.length;
  const lostKey = wait
    ? [
        [
          'The key is lost',
          `${need} of the helpers name${need === 1 ? 's' : ''} a new owner, and ${sayDuration(wait)} later the wallet changes hands.`,
          'replace',
        ],
        [
          'The helpers try to take it',
          `${capitalize(owner)} can say no within ${sayDuration(wait)}. If ${owner === 'You' ? 'you' : 'they'} don’t notice, it’s gone.`,
          'stopReplace',
        ],
        ['The wait is over', 'Anyone can finish the handover. The old key stops working.', 'finishReplace'],
      ]
    : [['The key is lost', 'The money is stuck for good. There’s no way to replace it in this deal.', 'spend']];
  return {
    title: 'A wallet with limits',
    parties: [
      [owner, 'Controls it'],
      [
        joinNames(guards),
        count === 1
          ? 'Has to agree to bigger payments'
          : `Help. ${need} ${need === 1 ? 'has' : 'have'} to agree to bigger payments`,
      ],
    ],
    terms: [
      ['Everyday spending', 'Daily limit', daily],
      ['Bigger payments', 'Co-signing', `${need} of ${count}`],
      ['Lost key', 'Recovery', wait ? `${need} of ${count} can name a new owner, after ${sayDuration(wait)}` : 'None'],
    ],
    keep: [
      ['Money goes in', 'From anyone.', 'putIn'],
      [`${does(owner, 'spend')} within the limit`, 'It goes straight out.', 'spend'],
      [`${does(owner, 'ask')} for more`, 'It waits for the helpers.', 'ask'],
      ['Enough helpers agree', 'It’s sent right away.', 'agree'],
    ],
    breaks: [
      [
        `A thief gets ${owner === 'You' ? 'your' : 'their'} key`,
        `They can take up to ${daily} a day until someone stops them.`,
        'spend',
      ],
      ...lostKey,
    ],
    trust: [`The helpers, not to work together against ${lowerYou(owner)}.`],
  };
}

function random(dice) {
  const guards = ['Ben', 'Cara', 'Dev', 'Elena'].slice(0, dice.int(1, 4));
  return {
    owner: dice.pick(['Ana', 'You']),
    daily: dice.cash(),
    need: dice.int(1, guards.length),
    guards,
    ...(dice.chance(0.7) ? { wait: dice.days(5) } : {}),
  };
}

export const wallet = { id: 'wallet', says, check, notes, restate, code, simulate, sheet, random };
