// Numbered tickets, with an optional cut of every resale and an optional limit on the resale price.
import {
  INT,
  MONEY,
  NAME,
  PCT,
  TITLE,
  capitalize,
  cents2,
  does,
  lowerYou,
  parseDollars,
  parseInteger,
  parsePercent,
  person,
  sayDollars,
  sayPercent,
  sayWhole,
} from '../shared.js';
import { contract, moneyConstant } from './contract.js';
import { accept, books, refuse } from './simulator.js';

const BUYERS = ['Ben', 'Cara'];

const says = {
  who: {
    type: 'pay',
    re: `(${NAME}) sells? ${INT} tickets? called ${TITLE} for (${MONEY}) each`,
    read: ([, seller, count, title, price]) => ({
      seller: person(seller),
      count: parseInteger(count),
      title: title.trim(),
      price: parseDollars(price),
    }),
  },
  cut: {
    type: 'step',
    re: `(${NAME}) gets? ${PCT} of every resale`,
    read: ([, maker, cut]) => ({ maker: person(maker), cut: parsePercent(cut) }),
  },
  cap: {
    type: 'cancel',
    re: `Nobody can resell for more than (${MONEY})`,
    read: ([, cap]) => ({ cap: parseDollars(cap) }),
  },
};

// A cut of zero is an error, but no cut at all is fine, so these look for the field and not its value.
const hasCut = deal => 'cut' in deal;
const hasCap = deal => 'cap' in deal;

const check = deal =>
  [
    (deal.count < 1 || deal.count > 1000000) && 'There can be between 1 and 1,000,000 tickets.',
    hasCut(deal) && (deal.cut < 1 || deal.cut > 5000) && 'The resale cut has to be between 0.01% and 50%.',
  ].filter(Boolean);

const notes = deal =>
  [
    'Tickets can only change hands through this contract. That’s what makes the resale rules stick, and it also means other marketplaces won’t list them.',
    !hasCap(deal) && 'You didn’t limit resale prices, so people can ask for anything.',
  ].filter(Boolean);

function restate(deal) {
  const { seller, count, title, price, maker, cut, cap } = deal;
  const sentences = [
    `${does(seller, 'sell')} ${sayWhole(count)} ticket${count === 1 ? '' : 's'} called ${title} for ${sayDollars(price)} each.`,
  ];
  if (hasCut(deal)) sentences.push(`${does(maker, 'get')} ${sayPercent(cut)} of every resale.`);
  if (hasCap(deal)) sentences.push(`Nobody can resell for more than ${sayDollars(cap)}.`);
  return sentences.join(' ');
}

const code = (deal, header) =>
  contract('Tickets', {
    ...header,
    uses: ['usd', 'owed'],
    constants: [
      ['name', `"${header.clean(deal.title)}"`, '', 'string'],
      ['COUNT', deal.count, ''],
      moneyConstant('PRICE', deal.price),
      ...(hasCut(deal)
        ? [['CUT', deal.cut, sayPercent(deal.cut) + ' of every resale, in hundredths of a percent']]
        : []),
      ...(hasCap(deal) ? [moneyConstant('MOST', deal.cap)] : []),
    ],
    people: [['seller', deal.seller], ...(hasCut(deal) ? [['maker', deal.maker]] : [])],
    state: `
    uint256 public sold;
    mapping(uint256 => address) public ownerOf; // each ticket has its own number and its own owner
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => uint256) public asking; // zero means it isn't for sale

    event Transfer(address indexed from, address indexed to, uint256 indexed id);
`,
    body: `
    function buy() external {
        require(sold < COUNT, "sold out");
        sold++;
        _move(address(0), msg.sender, sold);
        owed[seller] += PRICE;
        _take(PRICE);
    }

    // Put a ticket up for resale. A price of zero takes it down.
    function resell(uint256 id, uint256 price) external {
        require(ownerOf[id] == msg.sender, "not your ticket");
        require(price < 1e30${hasCap(deal) ? ' && price <= MOST' : ''}, "price is too high");
        asking[id] = price;
    }

    // The buyer repeats the price, so the seller can't raise it at the last second.
    function buyResale(uint256 id, uint256 price) external {
        require(asking[id] != 0, "not for sale");
        require(asking[id] == price, "price changed");
        address from = ownerOf[id];
        require(from != msg.sender, "already yours");
        asking[id] = 0;
        _move(from, msg.sender, id);
${
  hasCut(deal)
    ? `        uint256 share = (price * CUT) / 10000;
        owed[maker] += share;
        owed[from] += price - share;
`
    : '        owed[from] += price;\n'
}        _take(price);
    }

    function _move(address from, address to, uint256 id) private {
        if (from != address(0)) balanceOf[from]--;
        balanceOf[to]++;
        ownerOf[id] = to;
        emit Transfer(from, to, id);
    }
`,
  });

function simulate(deal) {
  const { seller, maker, count } = deal;
  const price = BigInt(deal.price);
  const cap = hasCap(deal) ? BigInt(deal.cap) : null;
  const people = new Set([seller, ...(hasCut(deal) ? [maker] : []), ...BUYERS]);
  const sim = books([...people]);
  const { S: state, functions } = sim;
  Object.assign(state, { sold: 0, owners: {}, asking: {} }); // owners and asking prices, by ticket number

  functions.buy = who => {
    if (state.sold >= count) return refuse('sold out');
    state.sold++;
    state.owners[state.sold] = who;
    sim.take(who, price);
    sim.owe(seller, price);
    return accept(`${capitalize(who)} bought ticket ${state.sold} for ${sayDollars(price)}.`);
  };
  functions.resell = (who, id, asked) => {
    if (state.owners[id] !== who) return refuse('not your ticket');
    if (asked >= 10n ** 30n || (cap !== null && asked > cap)) return refuse('price is too high');
    state.asking[id] = asked;
    return accept(
      asked
        ? `${capitalize(who)} put ticket ${id} up for ${cents2(asked)}.`
        : `${capitalize(who)} took ticket ${id} off sale.`,
    );
  };
  functions.buyResale = (who, id, offered) => {
    if (!state.asking[id]) return refuse('not for sale');
    if (state.asking[id] !== offered) return refuse('price changed');
    const from = state.owners[id];
    if (from === who) return refuse('already yours');
    state.asking[id] = 0n;
    state.owners[id] = who;
    const cut = hasCut(deal) ? (offered * BigInt(deal.cut)) / 10000n : 0n;
    if (cut) sim.owe(maker, cut);
    sim.take(who, offered);
    sim.owe(from, offered - cut);
    const royalty = hasCut(deal) ? ` ${cents2(cut)} of that went to ${lowerYou(maker)}.` : '';
    return accept(`${capitalize(who)} bought ticket ${id} from ${lowerYou(from)} for ${cents2(offered)}.${royalty}`);
  };

  const ticketsOf = who =>
    Object.keys(state.owners)
      .filter(id => state.owners[id] === who)
      .map(Number);
  const offersFor = who =>
    Object.keys(state.asking)
      .filter(id => state.asking[id] && state.owners[id] !== who)
      .map(Number);
  const highPrice = cap ?? price * 3n;
  const buyerMoves = who => {
    const moves = [{ who, label: `Buy a ticket for ${sayDollars(price)}`, fn: 'buy' }];
    const mine = ticketsOf(who).at(-1);
    if (mine)
      for (const asked of [highPrice, highPrice * 5n])
        moves.push({ who, label: `Resell ticket ${mine} for ${cents2(asked)}`, fn: 'resell', args: [mine, asked] });
    const [offer] = offersFor(who);
    if (offer) {
      const asked = state.asking[offer];
      moves.push({ who, label: `Buy ticket ${offer} for ${cents2(asked)}`, fn: 'buyResale', args: [offer, asked] });
    }
    moves.push(sim.withdrawMove(who));
    return moves;
  };
  sim.moves = () => [
    ...BUYERS.flatMap(buyerMoves),
    sim.withdrawMove(seller),
    ...(hasCut(deal) && maker !== seller ? [sim.withdrawMove(maker)] : []),
    { who: 'A stranger', label: 'Try to sell ticket 1', fn: 'resell', args: [1, price] },
  ];
  sim.views = () => [
    ['sold', [], BigInt(state.sold)],
    ...Object.keys(state.owners).flatMap(id => [
      ['ownerOf', [BigInt(id)], { who: state.owners[id] }],
      ['asking', [BigInt(id)], state.asking[id] || 0n],
    ]),
    ...BUYERS.map(who => ['balanceOf', [{ who }], BigInt(ticketsOf(who).length)]),
  ];
  const ticketLine = id => {
    const sale = state.asking[id] ? `, for sale at ${cents2(state.asking[id])}` : '';
    return `Ticket ${id}: ${lowerYou(state.owners[id])}${sale}`;
  };
  sim.lines = () => [
    `${sayWhole(state.sold)} of ${sayWhole(count)} sold`,
    ...Object.keys(state.owners).slice(-5).map(ticketLine),
  ];
  sim.flow = [
    ['Someone buys', sayDollars(price), 'buy'],
    ['They put it up for resale', cap === null ? 'at any price' : `${sayDollars(cap)} at most`, 'resell'],
    ['Someone else buys it', 'through the contract', 'buyResale'],
    ...(hasCut(deal) ? [[`${does(maker, 'get')} ${sayPercent(deal.cut)}`, 'every time, by itself', 'buyResale']] : []),
  ];
  sim.side = [];
  sim.jumps = [];
  return sim;
}

function sheet(deal) {
  const { seller, maker, title, count } = deal;
  const price = sayDollars(deal.price);
  const cut = hasCut(deal) && sayPercent(deal.cut);
  const cap = hasCap(deal) && sayDollars(deal.cap);
  return {
    title,
    parties: [
      [seller, 'Sells them'],
      ...(cut ? [[maker, `Gets ${cut} of resales`]] : []),
      ['Anyone', 'Can buy and resell'],
    ],
    terms: [
      ['How many', 'Supply', sayWhole(count)],
      ['Price', 'Primary sale price', price],
      ['Resale cut', 'Royalty', cut ? `${cut} to ${lowerYou(maker)}` : 'None'],
      ['Resale limit', 'Price ceiling', cap || 'None'],
    ],
    keep: [
      ['Someone buys one', `They own a numbered ticket, and ${price} is ready for ${lowerYou(seller)}.`, 'buy'],
      ['An owner puts it up for resale', cap ? `At ${cap} or less.` : 'At any price.', 'resell'],
      [
        'Someone buys the resale',
        `The ticket changes hands and the money is divided${cut ? `, ${cut} to ${lowerYou(maker)}` : ''}.`,
        'buyResale',
      ],
      ['Money is ready', 'Each person takes their own out.', 'withdraw'],
    ],
    breaks: [
      ...(cap ? [[`Someone asks more than ${cap}`, 'Refused.', 'resell']] : []),
      [
        'Two people deal in cash on the side',
        'The contract can’t see that. It only stops the ticket from moving any other way.',
        'buyResale',
      ],
      [
        'The show is cancelled',
        `There are no refunds in this contract. ${capitalize(seller)} already ${seller === 'You' ? 'have' : 'has'} the money.`,
        'buy',
      ],
    ],
    trust: [`${capitalize(seller)}, to put on the show and honor the tickets.`],
  };
}

const random = dice => ({
  seller: dice.pick(['Ana', 'You']),
  count: dice.int(1, 6),
  title: dice.pick(['Cow Night', 'Show 12', 'The Big One']),
  price: dice.cash(),
  ...(dice.chance(0.7) ? { maker: dice.pick(['Ana', 'the band']), cut: dice.int(1, 5000) } : {}),
  ...(dice.chance(0.6) ? { cap: dice.cash() } : {}),
});

export const tickets = { id: 'tickets', says, check, notes, restate, code, simulate, sheet, random };
