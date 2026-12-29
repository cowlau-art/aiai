// A fixed-supply ERC-20 coin, with an optional airdrop for a list of people.
import {
  DUR,
  INT,
  LIST,
  NAME,
  TITLE,
  capitalize,
  does,
  joinNames,
  lowerYou,
  parseInteger,
  person,
  personList,
  sameName,
  sayWhole,
  verb,
} from '../shared.js';
import { DAY, parseDuration, sayDuration, seconds } from '../units.js';
import { contract, timeConstant } from './contract.js';
import { DAY_JUMP, accept, books, jumpBy, refuse } from './simulator.js';

const ONE_COIN = 10n ** 18n; // the smallest pieces in one coin
const CONTRACT = 'The contract'; // holds the airdrop until it's claimed
const STRANGER = 'A stranger';

const says = {
  who: {
    type: 'pay',
    re: `Make ${INT} coins called ${TITLE} with the symbol ([A-Z]{2,8})`,
    read: ([, supply, title, symbol]) => ({ supply: parseInteger(supply), title: title.trim(), symbol }),
  },
  drop: {
    type: 'step',
    re: `(${LIST}) can each claim ${INT} within (${DUR})`,
    read: ([, friends, each, within]) => ({
      friends: personList(friends),
      each: parseInteger(each),
      within: parseDuration(within),
    }),
  },
  rest: {
    type: 'approver',
    re: `(${NAME}) gets? the (?:rest|coins)`,
    read: ([, owner]) => ({ owner: person(owner) }),
    ask: ({ friends }) => {
      const what = friends ? 'rest' : 'coins';
      return [`Who gets the ${what}?`, [`I get the ${what}`, `Ana gets the ${what}`]];
    },
  },
};

function check({ supply, friends, each, within }) {
  const problems = [(supply < 1 || supply > 1e15) && 'There can be between 1 and 1,000,000,000,000,000 coins.'];
  if (friends) {
    const claimable = each * friends.length;
    problems.push(
      friends.length > 20 && 'Up to 20 people can claim.',
      sameName(...friends) && 'The same person is on the list twice.',
      claimable > supply && `That’s ${sayWhole(claimable)} coins to claim, and there are only ${sayWhole(supply)}.`,
      (each < 1 || seconds(within) < 1) && 'Each person needs something to claim, and time to do it.',
    );
  }
  return problems.filter(Boolean);
}

const notes = () => [
  'No more coins can ever be made, and nobody can freeze or take them. A coin has no value just because it exists, and selling one can break securities law.',
];

function restate({ supply, title, symbol, friends, each, within, owner }) {
  const airdrop = friends
    ? ` ${capitalize(joinNames(friends))} can each claim ${sayWhole(each)} within ${sayDuration(within)}.`
    : '';
  return `Make ${sayWhole(supply)} coins called ${title} with the symbol ${symbol}.${airdrop} ${does(owner, 'get')} the ${friends ? 'rest' : 'coins'}.`;
}

function code(deal, header) {
  const { friends } = deal;
  const setAside = friends ? `${BigInt(deal.each) * BigInt(friends.length)} * 1e18` : '';
  const ownerGets = `totalSupply${friends ? ` - ${setAside}` : ''}`;
  return contract('Coin', {
    ...header,
    constants: [
      ['name', `"${header.clean(deal.title)}"`, '', 'string'],
      ['symbol', `"${deal.symbol}"`, '', 'string'],
      ['decimals', 18, 'one coin splits into 10^18 pieces, the same as ETH', 'uint8'],
      ['totalSupply', `${deal.supply} * 1e18`, ''],
      ...(friends ? [['EACH', `${deal.each} * 1e18`, ''], timeConstant('WITHIN', deal.within)] : []),
    ],
    people: [['owner', deal.owner]],
    lists: friends ? [['friends', friends]] : [],
    state: `
${
  friends
    ? `    uint256 public immutable startedAt;
    mapping(address => bool) public claimed;
    bool public swept;
`
    : ''
}    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 amount);
    event Approval(address indexed from, address indexed spender, uint256 amount);
`,
    setup: `${
      friends
        ? `        startedAt = block.timestamp;
        balanceOf[address(this)] = ${setAside};
        emit Transfer(address(0), address(this), ${setAside});
`
        : ''
    }        balanceOf[owner_] += ${ownerGets};
        emit Transfer(address(0), owner_, ${ownerGets});
`,
    body: `
    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "not allowed that much");
        allowance[from][msg.sender] -= amount;
        _move(from, to, amount);
        return true;
    }
${
  friends
    ? `
    // The airdrop. Everyone on the list can claim once.
    function claim() external {
        bool listed;
        for (uint256 i = 0; i < ${friends.length}; i++) if (friends[i] == msg.sender) listed = true;
        require(listed, "not on the list");
        require(!claimed[msg.sender], "already claimed");
        require(block.timestamp < startedAt + WITHIN, "too late");
        claimed[msg.sender] = true;
        _move(address(this), msg.sender, EACH);
    }

    // Whatever nobody claimed goes to the owner.
    function sweep() external {
        require(msg.sender == owner, "only the owner");
        require(block.timestamp >= startedAt + WITHIN, "too early");
        require(!swept, "already swept");
        swept = true;
        _move(address(this), owner, balanceOf[address(this)]);
    }
`
    : ''
}
    function _move(address from, address to, uint256 amount) private {
        require(to != address(0), "bad address");
        require(balanceOf[from] >= amount, "not enough coins");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
`,
  });
}

function simulate(deal) {
  const { owner, symbol, supply } = deal;
  const friends = deal.friends || [];
  const hasAirdrop = friends.length > 0;
  const each = hasAirdrop ? BigInt(deal.each) * ONE_COIN : 0n;
  const setAside = each * BigInt(friends.length);
  const claimsEnd = hasAirdrop ? seconds(deal.within) : 0; // the clock starts when the contract is made
  const sayCoins = amount => `${sayWhole(amount / ONE_COIN)} ${symbol}`;

  const sim = books([...new Set([owner, ...friends, ...(hasAirdrop ? [] : ['Ben'])])]);
  const { S: state, functions } = sim;
  // `coins` tells the page to show coins in place of dollars.
  Object.assign(state, { balances: {}, allowances: {}, claimed: {}, swept: false, coins: symbol });
  const balanceOf = who => state.balances[who] || 0n;
  const add = (who, amount) => {
    state.balances[who] = balanceOf(who) + amount;
  };
  add(CONTRACT, setAside);
  add(owner, BigInt(supply) * ONE_COIN - setAside);

  // Returns a refusal, or nothing if it worked.
  const move = (from, to, amount) => {
    if (balanceOf(from) < amount) return refuse('not enough coins');
    add(from, -amount);
    add(to, amount);
  };
  // Allowances are kept under "owner|spender".
  const allowanceKey = (from, spender) => `${from}|${spender}`;

  functions.transfer = (who, to, amount) =>
    move(who, to.who, amount) || accept(`${capitalize(who)} sent ${sayCoins(amount)} to ${lowerYou(to.who)}.`);
  functions.approve = (who, spender, amount) => {
    state.allowances[allowanceKey(who, spender.who)] = amount;
    return accept(`${capitalize(who)} let ${lowerYou(spender.who)} spend up to ${sayCoins(amount)}.`);
  };
  functions.transferFrom = (who, from, to, amount) => {
    const key = allowanceKey(from.who, who);
    const allowed = state.allowances[key] || 0n;
    if (allowed < amount) return refuse('not allowed that much');
    const refusal = move(from.who, to.who, amount);
    if (refusal) return refusal;
    state.allowances[key] = allowed - amount;
    return accept(`${capitalize(who)} moved ${sayCoins(amount)} from ${lowerYou(from.who)} to ${lowerYou(to.who)}.`);
  };
  if (hasAirdrop) {
    functions.claim = who => {
      if (!friends.includes(who)) return refuse('not on the list');
      if (state.claimed[who]) return refuse('already claimed');
      if (state.now >= claimsEnd) return refuse('too late');
      state.claimed[who] = true;
      move(CONTRACT, who, each);
      return accept(`${capitalize(who)} claimed ${sayCoins(each)}.`);
    };
    functions.sweep = who => {
      if (who !== owner) return refuse('only the owner');
      if (state.now < claimsEnd) return refuse('too early');
      if (state.swept) return refuse('already swept');
      state.swept = true;
      const unclaimed = balanceOf(CONTRACT);
      move(CONTRACT, who, unclaimed);
      return accept(`${capitalize(who)} took the ${sayCoins(unclaimed)} nobody claimed.`);
    };
  }
  delete functions.withdraw; // this contract never holds dollars or ETH

  const other = sim.people.find(name => name !== owner) || 'Ben';
  const gift = BigInt(Math.max(1, Math.floor(supply / 100))) * ONE_COIN;
  sim.moves = () => [
    { who: owner, label: `Send ${lowerYou(other)} ${sayCoins(gift)}`, fn: 'transfer', args: [{ who: other }, gift] },
    {
      who: owner,
      label: `Let ${lowerYou(other)} spend ${sayCoins(gift)} of ${owner === 'You' ? 'yours' : 'theirs'}`,
      fn: 'approve',
      args: [{ who: other }, gift],
    },
    {
      who: other,
      label: `Spend ${sayCoins(gift)} of ${owner === 'You' ? 'your' : `${owner}’s`} coins`,
      fn: 'transferFrom',
      args: [{ who: owner }, { who: other }, gift],
    },
    ...friends.map(who => ({ who, label: `Claim ${sayCoins(each)}`, fn: 'claim' })),
    ...(hasAirdrop
      ? [
          { who: owner, label: 'Take what nobody claimed', fn: 'sweep' },
          { who: STRANGER, label: 'Try to claim', fn: 'claim' },
        ]
      : [
          {
            who: STRANGER,
            label: 'Try to send coins they don’t have',
            fn: 'transfer',
            args: [{ who: STRANGER }, ONE_COIN],
          },
        ]),
  ];
  sim.views = () => [
    ...[...sim.people, STRANGER].map(who => ['balanceOf', [{ who }], balanceOf(who)]),
    ['totalSupply', [], BigInt(supply) * ONE_COIN],
    ...Object.entries(state.allowances).map(([key, amount]) => [
      'allowance',
      key.split('|').map(who => ({ who })),
      amount,
    ]),
  ];
  sim.lines = () => {
    const lines = [`${sayWhole(supply)} ${symbol} exist. There will never be more.`];
    if (hasAirdrop) {
      const deadline = state.now < claimsEnd ? ` until day ${Math.ceil(claimsEnd / DAY)}` : '';
      lines.push(`${sayCoins(balanceOf(CONTRACT))} still to be claimed${deadline}`);
    }
    return lines;
  };
  sim.holds = who => sayCoins(balanceOf(who));
  sim.flow = [
    ['The coins are made', 'once, all together', null],
    ...(hasAirdrop ? [['People on the list claim', sayCoins(each) + ' each', 'claim']] : []),
    ['Anyone can send them', 'the contract keeps the count', ['transfer', 'transferFrom', 'approve']],
  ];
  sim.side = hasAirdrop ? [['Time runs out', `${lowerYou(owner)} ${verb(owner, 'get')} what’s left`, 'sweep']] : [];
  sim.jumps = hasAirdrop ? [DAY_JUMP, jumpBy(deal.within)] : [];
  return sim;
}

function sheet({ title, symbol, supply, friends, each, within, owner }) {
  return {
    title: `${title} (${symbol})`,
    parties: [
      [owner, friends ? 'Gets the rest' : 'Gets all of them'],
      ...(friends ? [[joinNames(friends), `Can each claim ${sayWhole(each)}`]] : []),
    ],
    terms: [
      ['How many', 'Fixed supply', `${sayWhole(supply)}, and never more`],
      ...(friends
        ? [
            ['Set aside', 'Airdrop', `${sayWhole(each * friends.length)} for ${friends.length} people`],
            ['Time to claim', 'Claim window', sayDuration(within)],
          ]
        : []),
      ['Standard', 'Token standard', 'ERC-20, so wallets understand it'],
    ],
    keep: [
      ...(friends
        ? [['Someone on the list claims in time', `They get ${sayWhole(each)} ${symbol}, once.`, 'claim']]
        : []),
      ['Someone sends coins', 'They move right away.', 'transfer'],
      ['Someone lets another person spend theirs', 'Up to the amount they set, until they change it.', 'approve'],
      ['That person spends them', 'The limit goes down by the same amount.', 'transferFrom'],
    ],
    breaks: [
      ...(friends ? [['Someone doesn’t claim in time', `${capitalize(owner)} can take what’s left.`, 'sweep']] : []),
      ['Coins go to the wrong address', 'They’re gone. Nobody can reverse it.', 'transfer'],
    ],
    trust: [
      `${capitalize(owner)}, who starts with ${friends ? 'most of ' : ''}the coins and can sell them at any time.`,
    ],
  };
}

function random(dice) {
  const friends = ['Ben', 'Cara', 'Dev', 'the band'].slice(0, dice.int(2, 4));
  const each = dice.int(1, 1000);
  return {
    supply: each * 4 + dice.int(0, 1000000),
    title: dice.pick(['Cow Coin', 'Moo']),
    symbol: dice.pick(['COW', 'MOO']),
    ...(dice.chance(0.7) ? { friends, each, within: dice.days(20) } : {}),
    owner: dice.pick(['Ana', 'You', 'Ben']),
  };
}

export const coin = { id: 'coin', says, check, notes, restate, code, simulate, sheet, random };
