// A pool where people trade ETH and dollars. A formula sets the price.
import {
  MONEY,
  NAME,
  PCT,
  about,
  capitalize,
  cents2,
  does,
  parseDollars,
  parseEther,
  parsePercent,
  person,
  sayDollars,
  sayEther,
  sayPercent,
} from '../shared.js';
import { contract, moneyConstant } from './contract.js';
import { accept, books, etherFor, refuse } from './simulator.js';

const says = {
  who: {
    type: 'pay',
    re: `(${NAME}) opens? a pool with (${MONEY}) and (${MONEY})`,
    read: ([, owner, coins, dollars]) => ({
      owner: person(owner),
      coins: parseEther(coins),
      dollars: parseDollars(dollars),
    }),
  },
  fee: {
    type: 'time',
    re: `Each trade pays ${PCT}`,
    read: ([, fee]) => ({ fee: parsePercent(fee) }),
    ask: () => ['What does each trade pay?', ['Each trade pays 0.3%', 'Each trade pays 1%']],
  },
};

const check = ({ fee }) =>
  [fee > 1000 && 'The fee can be up to 10%.', fee < 1 && 'The fee has to be at least 0.01%.'].filter(Boolean);

const notes = () => [
  'Nobody sets the price in a pool. It moves by itself with every trade, so it doesn’t need Chainlink.',
];

const restate = ({ owner, coins, dollars, fee }) =>
  `${does(owner, 'open')} a pool with ${sayEther(coins)} and ${sayDollars(dollars)}. Each trade pays ${sayPercent(fee)}.`;

const code = (deal, header) =>
  contract('Pool', {
    ...header,
    uses: ['usd', 'eth'],
    constants: [
      ['START_ETH', deal.coins, sayEther(deal.coins)],
      moneyConstant('START_DOLLARS', deal.dollars),
      ['FEE', deal.fee, sayPercent(deal.fee) + ', in hundredths of a percent'],
    ],
    people: [['owner', deal.owner]],
    state: `
    uint256 public coins; // ETH in the pool
    uint256 public dollars; // dollars in the pool
    bool public opened;
`,
    body: `
    function open() external payable {
        require(msg.sender == owner, "only the owner");
        require(!opened, "already open");
        require(msg.value == START_ETH, "wrong amount");
        opened = true;
        coins = START_ETH;
        dollars = START_DOLLARS;
        _take(START_DOLLARS);
    }

    // The two sides multiplied together never go down. That rule alone sets the price.
    function quote(uint256 sent, uint256 from, uint256 to) public pure returns (uint256) {
        uint256 counted = sent * (10000 - FEE);
        return (counted * to) / (from * 10000 + counted);
    }

    // The buyer says the least they'll accept. If someone else's trade moves the price past that, nothing happens.
    function buyEth(uint256 pay, uint256 least) external {
        require(coins > 0, "not open");
        require(pay > 0, "nothing sent");
        uint256 bought = quote(pay, dollars, coins);
        require(bought >= least && bought > 0, "price moved");
        dollars += pay;
        coins -= bought;
        _take(pay);
        _sendEth(msg.sender, bought);
    }

    function sellEth(uint256 least) external payable {
        require(coins > 0, "not open");
        require(msg.value > 0, "nothing sent");
        uint256 got = quote(msg.value, coins, dollars);
        require(got >= least && got > 0, "price moved");
        coins += msg.value;
        dollars -= got;
        _send(msg.sender, got);
    }

    function close() external {
        require(msg.sender == owner, "only the owner");
        require(coins > 0, "not open");
        uint256 allCoins = coins;
        uint256 allDollars = dollars;
        coins = 0;
        dollars = 0;
        _send(owner, allDollars);
        _sendEth(owner, allCoins);
    }
`,
  });

function simulate({ owner, fee, ...deal }) {
  const startEther = BigInt(deal.coins);
  const startDollars = BigInt(deal.dollars);
  const afterFee = BigInt(10000 - fee);
  const sim = books([owner, 'Ben', 'Cara']);
  const { S: state, functions } = sim;
  Object.assign(state, { etherInPool: 0n, dollarsInPool: 0n, opened: false });

  // The same as quote() in the contract: send this much to one side, and get this much of the other.
  const quote = (sent, from, to) => {
    const counted = sent * afterFee;
    return (counted * to) / (from * 10000n + counted);
  };
  // Dollars for one ETH, to go with Chainlink's 8 decimals. Dividing by 100 gives the 6 that dollars have.
  const sayPrice = () => cents2(etherFor(state.dollarsInPool, state.etherInPool) / 100n);

  functions.open = (who, value) => {
    if (who !== owner) return refuse('only the owner');
    if (state.opened) return refuse('already open');
    if (value !== startEther) return refuse('wrong amount');
    state.opened = true;
    state.etherInPool = startEther;
    state.dollarsInPool = startDollars;
    sim.takeEth(who, startEther);
    sim.take(who, startDollars);
    return accept(`${capitalize(who)} opened the pool at ${sayPrice()} for each ETH.`);
  };
  functions.buyEth = (who, paid, least) => {
    if (state.etherInPool === 0n) return refuse('not open');
    if (paid === 0n) return refuse('nothing sent');
    const bought = quote(paid, state.dollarsInPool, state.etherInPool);
    if (bought < least || bought === 0n) return refuse('price moved');
    state.dollarsInPool += paid;
    state.etherInPool -= bought;
    sim.take(who, paid);
    sim.payEth(who, bought);
    return accept(`${capitalize(who)} bought ${about(bought)} for ${cents2(paid)}. The price is now ${sayPrice()}.`);
  };
  functions.sellEth = (who, least, sold) => {
    if (state.etherInPool === 0n) return refuse('not open');
    if (sold === 0n) return refuse('nothing sent');
    const got = quote(sold, state.etherInPool, state.dollarsInPool);
    if (got < least || got === 0n) return refuse('price moved');
    state.etherInPool += sold;
    state.dollarsInPool -= got;
    sim.takeEth(who, sold);
    sim.pay(who, got);
    return accept(`${capitalize(who)} sold ${about(sold)} for ${cents2(got)}. The price is now ${sayPrice()}.`);
  };
  functions.close = who => {
    if (who !== owner) return refuse('only the owner');
    if (state.etherInPool === 0n) return refuse('not open');
    const ether = state.etherInPool;
    const dollars = state.dollarsInPool;
    state.etherInPool = 0n;
    state.dollarsInPool = 0n;
    sim.pay(who, dollars);
    sim.payEth(who, ether);
    return accept(`${capitalize(who)} closed the pool with ${about(ether)} and ${cents2(dollars)}.`);
  };

  const smallTrade = startDollars / 100n || 1n;
  const bigTrade = startDollars / 5n || 1n;
  const etherToSell = startEther / 20n || 1n;
  // What the small trade gets at the starting price, less the fee and 2% of slack.
  const leastAtStart = (smallTrade * startEther * afterFee * 98n) / (startDollars * 1000000n);
  sim.moves = () => [
    { who: owner, label: 'Open the pool', fn: 'open', value: startEther },
    { who: 'Ben', label: `Buy ${cents2(smallTrade)} of ETH`, fn: 'buyEth', args: [smallTrade, 0n] },
    { who: 'Ben', label: `Buy ${cents2(bigTrade)} of ETH`, fn: 'buyEth', args: [bigTrade, 0n] },
    { who: 'Cara', label: `Sell ${about(etherToSell)}`, fn: 'sellEth', args: [0n], value: etherToSell },
    {
      who: 'Cara',
      label: `Buy ${cents2(smallTrade)}, but only at the starting price`,
      fn: 'buyEth',
      args: [smallTrade, leastAtStart],
    },
    { who: owner, label: 'Close the pool', fn: 'close' },
  ];
  sim.views = () => [
    ['coins', [], state.etherInPool],
    ['dollars', [], state.dollarsInPool],
  ];
  sim.lines = () => {
    if (!state.etherInPool) return [state.opened ? 'Closed.' : 'Not open yet.'];
    return [`${about(state.etherInPool)} and ${cents2(state.dollarsInPool)}`, `Price now: ${sayPrice()} for each ETH`];
  };
  const trades = ['buyEth', 'sellEth'];
  sim.flow = [
    ['The pool opens', 'with ETH and dollars', 'open'],
    ['Someone trades', 'one side goes in', trades],
    ['The price moves', 'by a fixed formula', trades],
    ['They get the other side', 'in the same moment', trades],
  ];
  sim.side = [[does(owner, 'close'), 'and keeps the fees', 'close']];
  sim.jumps = [];
  return sim;
}

function sheet({ owner, coins, dollars, fee }) {
  const startPrice = (BigInt(dollars) * 10n ** 18n) / BigInt(coins);
  return {
    title: 'A pool people trade with',
    parties: [
      [owner, 'Opens it and earns the fees'],
      ['Anyone', 'Can trade'],
    ],
    terms: [
      ['Starts with', 'Initial liquidity', `${sayEther(coins)} and ${sayDollars(dollars)}`],
      ['Starting price', 'Opening price', `${cents2(startPrice)} for each ETH`],
      ['Fee', 'Swap fee', `${sayPercent(fee)} of each trade`],
      ['How the price moves', 'Constant product formula', 'ETH in the pool × dollars in the pool never goes down'],
    ],
    keep: [
      [`${does(owner, 'open')} the pool`, 'Both sides go in together.', 'open'],
      ['Someone buys ETH', 'Dollars go in, ETH comes out, and the price goes up.', 'buyEth'],
      ['Someone sells ETH', 'ETH goes in, dollars come out, and the price goes down.', 'sellEth'],
      [`${does(owner, 'close')} it`, `${does(owner, 'get')} everything left, fees included.`, 'close'],
    ],
    breaks: [
      [
        'Someone trades ahead of you',
        'If the price passes the limit you set, your trade is refused. With no limit, you just get less.',
        'buyEth',
      ],
      [
        'The price elsewhere moves',
        `Traders take the cheap side until the pool catches up. ${capitalize(owner)} can end up with less than if ${owner === 'You' ? 'you’d' : 'they’d'} just kept both. Traders call that impermanent loss.`,
        'quote',
      ],
    ],
    trust: [`${capitalize(owner)}, to keep it open. ${owner === 'You' ? 'You' : 'They'} can close it at any time.`],
  };
}

const random = dice => ({
  owner: dice.pick(['Ana', 'You']),
  coins: dice.coins(),
  dollars: dice.cash(),
  fee: dice.int(1, 1000),
});

export const pool = { id: 'pool', says, check, notes, restate, code, simulate, sheet, random };
