// One shared pot. Payments pass by vote, and votes count by money put in.
import {
  DUR,
  LIST,
  PCT,
  capitalize,
  cents2,
  joinNames,
  lowerYou,
  parsePercent,
  personList,
  sameName,
  sayDollars,
  sayPercent,
} from '../shared.js';
import { parseDuration, sayDuration, seconds } from '../units.js';
import { contract, timeConstant } from './contract.js';
import { DAY_JUMP, accept, books, jumpBy, refuse } from './simulator.js';

const VENUE = 'the venue'; // who the demo's payments go to
const DOLLAR = 10n ** 6n;

const says = {
  who: {
    type: 'pay',
    re: `(${LIST}) pool (?:their|our) money`,
    read: ([, members]) => ({ members: personList(members) }),
  },
  pass: {
    type: 'approver',
    re: `A payment passes when more than ${PCT} of the money says yes within (${DUR})`,
    read: ([, need, within]) => ({ need: parsePercent(need), within: parseDuration(within) }),
    ask: () => [
      'How does a payment get approved?',
      [
        'A payment passes when more than 50% of the money says yes within 7 days',
        'A payment passes when more than 66% of the money says yes within 3 days',
      ],
    ],
  },
  leave: { type: 'refund', re: 'Anyone can leave with their share', read: () => ({ leave: true }) },
};

const check = ({ members, need, within }) =>
  [
    members.length > 20 && 'A group here can have up to 20 people.',
    sameName(...members) && 'The same person is in the group twice.',
    (need < 1 || need > 9999) && 'The vote has to need more than 0% and less than 100%.',
    seconds(within) < 1 && 'The vote has to last some time.',
  ].filter(Boolean);

const notes = ({ leave }) =>
  [
    'Votes count by money, not by person.',
    !leave && 'You didn’t say anyone can leave, so money only comes out through a vote.',
  ].filter(Boolean);

const restate = ({ members, need, within, leave }) =>
  `${capitalize(joinNames(members))} pool ${members.includes('You') ? 'our' : 'their'} money. A payment passes when more than ${sayPercent(need)} of the money says yes within ${sayDuration(within)}.${leave ? ' Anyone can leave with their share.' : ''}`;

const code = (deal, header) =>
  contract('GroupFund', {
    ...header,
    uses: ['usd', 'owed'],
    constants: [
      ['NEED', deal.need, `more than ${sayPercent(deal.need)}, in hundredths of a percent`],
      timeConstant('WITHIN', deal.within),
    ],
    people: [],
    lists: [['members', deal.members]],
    state: `
    uint256 public pot; // dollars in the fund
    uint256 public totalShares;
    mapping(address => uint256) public shares;

    // One vote at a time.
    uint256 public round;
    bool public voting;
    uint256 public endsAt;
    address public payTo;
    uint256 public payAmount;
    uint256 public yesShares;
    mapping(uint256 => mapping(address => bool)) public voted; // round, member
`,
    body: `
    modifier member() {
        bool found;
        for (uint256 i = 0; i < ${deal.members.length}; i++) if (members[i] == msg.sender) found = true;
        require(found, "only members");
        _;
    }

    // Shares can't change during a vote, so nobody can buy the result.
    function putIn(uint256 dollars) external member {
        require(!voting, "a vote is open");
        require(dollars > 0 && dollars < 1e30, "nothing sent");
        require(totalShares == 0 || pot > 0, "the fund is spent");
        uint256 bought = totalShares == 0 ? dollars : (dollars * totalShares) / pot;
        require(bought > 0, "too small");
        shares[msg.sender] += bought;
        totalShares += bought;
        pot += dollars;
        _take(dollars);
    }

    function suggest(address to_, uint256 amount_) external member {
        require(shares[msg.sender] > 0, "put money in first");
        require(!voting, "a vote is open");
        require(to_ != address(0), "bad address");
        require(amount_ > 0 && amount_ <= pot, "more than the fund has");
        round++;
        voting = true;
        endsAt = block.timestamp + WITHIN;
        payTo = to_;
        payAmount = amount_;
        yesShares = 0;
    }

    function voteYes() external member {
        require(voting, "no vote is open");
        require(block.timestamp < endsAt, "the vote is over");
        require(!voted[round][msg.sender], "already voted");
        require(shares[msg.sender] > 0, "put money in first");
        voted[round][msg.sender] = true;
        yesShares += shares[msg.sender];
        if (yesShares * 10000 > totalShares * NEED) {
            voting = false;
            pot -= payAmount;
            owed[payTo] += payAmount;
        }
    }

    // A vote that ran out of time fails.
    function closeVote() external {
        require(voting, "no vote is open");
        require(block.timestamp >= endsAt, "still voting");
        voting = false;
    }
${
  deal.leave
    ? `
    function leave() external {
        require(!voting, "a vote is open");
        uint256 mine = shares[msg.sender];
        require(mine > 0, "nothing due");
        uint256 part = (pot * mine) / totalShares;
        shares[msg.sender] = 0;
        totalShares -= mine;
        pot -= part;
        owed[msg.sender] += part;
    }
`
    : ''
}`,
  });

function simulate({ members, need, within, leave }) {
  const sim = books([...members, VENUE]);
  const { S: state, functions } = sim;
  // `vote` is the open vote: { to, amount, endsAt, yes, voted }.
  Object.assign(state, { pot: 0n, totalShares: 0n, shares: {}, vote: null, lastResult: '' });
  const isMember = who => members.includes(who);
  const sayPart = shares => (state.totalShares ? Number((shares * 1000n) / state.totalShares) / 10 + '%' : '0%');

  functions.putIn = (who, dollars) => {
    if (!isMember(who)) return refuse('only members');
    if (state.vote) return refuse('a vote is open');
    if (dollars <= 0n || dollars >= 10n ** 30n) return refuse('nothing sent');
    if (state.totalShares && !state.pot) return refuse('the fund is spent');
    const bought = state.totalShares ? (dollars * state.totalShares) / state.pot : dollars;
    if (!bought) return refuse('too small');
    state.shares[who] = (state.shares[who] || 0n) + bought;
    state.totalShares += bought;
    state.pot += dollars;
    sim.take(who, dollars);
    return accept(
      `${capitalize(who)} put in ${cents2(dollars)}, so ${who === 'You' ? 'you' : 'they'} have ${sayPart(state.shares[who])} of the votes.`,
    );
  };
  functions.suggest = (who, to, amount) => {
    if (!isMember(who)) return refuse('only members');
    if (!state.shares[who]) return refuse('put money in first');
    if (state.vote) return refuse('a vote is open');
    if (amount <= 0n || amount > state.pot) return refuse('more than the fund has');
    state.vote = { to: to.who, amount, endsAt: state.now + seconds(within), yes: 0n, voted: {} };
    return accept(`${capitalize(who)} suggested paying ${lowerYou(to.who)} ${cents2(amount)}. The vote is open.`);
  };
  functions.voteYes = who => {
    const { vote } = state;
    if (!isMember(who)) return refuse('only members');
    if (!vote) return refuse('no vote is open');
    if (state.now >= vote.endsAt) return refuse('the vote is over');
    if (vote.voted[who]) return refuse('already voted');
    if (!state.shares[who]) return refuse('put money in first');
    vote.voted[who] = true;
    vote.yes += state.shares[who];
    const passes = vote.yes * 10000n > state.totalShares * BigInt(need);
    if (passes) {
      state.pot -= vote.amount;
      sim.owe(vote.to, vote.amount);
      state.vote = null;
      state.lastResult = `Passed: ${cents2(vote.amount)} for ${lowerYou(vote.to)}.`;
    }
    const result = passes ? `, so ${cents2(vote.amount)} is ready for ${lowerYou(vote.to)}.` : '. It isn’t enough yet.';
    return accept(`${capitalize(who)} voted yes. ${sayPart(vote.yes)} of the money agrees${result}`, {
      branches: { 'yesShares * 10000 > totalShares * NEED': passes },
    });
  };
  functions.closeVote = () => {
    if (!state.vote) return refuse('no vote is open');
    if (state.now < state.vote.endsAt) return refuse('still voting');
    state.vote = null;
    state.lastResult = 'The last vote failed.';
    return accept('Time ran out, so the payment didn’t pass.');
  };
  if (leave)
    functions.leave = who => {
      if (state.vote) return refuse('a vote is open');
      const mine = state.shares[who] || 0n;
      if (!mine) return refuse('nothing due');
      const part = (state.pot * mine) / state.totalShares;
      state.shares[who] = 0n;
      state.totalShares -= mine;
      state.pot -= part;
      sim.owe(who, part);
      return accept(`${capitalize(who)} left with ${cents2(part)}.`);
    };

  // Different sums, so that people's votes weigh different amounts.
  const deposits = [500n, 300n, 200n, 100n].map(dollars => dollars * DOLLAR);
  const memberMoves = (who, i) => {
    const deposit = deposits[i % deposits.length];
    return [
      { who, label: `Put in ${sayDollars(deposit)}`, fn: 'putIn', args: [deposit] },
      { who, label: `Suggest $400 for ${VENUE}`, fn: 'suggest', args: [{ who: VENUE }, 400n * DOLLAR] },
      { who, label: 'Vote yes', fn: 'voteYes' },
      ...(leave ? [{ who, label: 'Leave with my share', fn: 'leave' }] : []),
      ...(state.owed[who] ? [sim.withdrawMove(who)] : []),
    ];
  };
  sim.moves = () => [
    ...members.flatMap(memberMoves),
    sim.withdrawMove(VENUE),
    { who: 'A stranger', label: 'Try to vote', fn: 'voteYes' },
    { who: 'A stranger', label: 'Close a vote that ran out of time', fn: 'closeVote' },
  ];
  sim.views = () => [
    ['pot', [], state.pot],
    ['totalShares', [], state.totalShares],
    ['voting', [], !!state.vote],
    ...members.map(who => ['shares', [{ who }], state.shares[who] || 0n]),
    ...(state.vote ? [['yesShares', [], state.vote.yes]] : []),
  ];
  const voteLine = ({ to, amount, yes }) =>
    `Voting on ${cents2(amount)} for ${lowerYou(to)}: ${sayPart(yes)} yes, needs more than ${sayPercent(need)}`;
  sim.lines = () => [
    `${cents2(state.pot)} in the fund`,
    state.vote ? voteLine(state.vote) : state.lastResult || 'No vote is open.',
  ];
  sim.holds = who => (isMember(who) ? sayPart(state.shares[who] || 0n) + ' of the votes' : '');
  sim.flow = [
    ['Everyone puts money in', 'their share is their vote', 'putIn'],
    ['Someone suggests a payment', 'one at a time', 'suggest'],
    [`More than ${sayPercent(need)} says yes`, `within ${sayDuration(within)}`, 'voteYes'],
    ['It’s paid', 'no treasurer', result => result.branches && Object.values(result.branches)[0] && 'voteYes'],
  ];
  sim.side = [
    ['Time runs out', 'nothing is paid', 'closeVote'],
    ...(leave ? [['Someone leaves', 'with their share', 'leave']] : []),
  ];
  sim.jumps = [DAY_JUMP, jumpBy(within)];
  return sim;
}

const sheet = ({ members, need, within, leave }) => ({
  title: 'A group fund',
  parties: [[joinNames(members), 'Put money in and vote']],
  terms: [
    ['Votes', 'Voting power', 'By money put in, not by person'],
    [
      'To pass',
      'Voting threshold',
      `More than ${sayPercent(need)} of the money. Exactly ${sayPercent(need)} isn’t enough`,
    ],
    ['Time to vote', 'Voting period', sayDuration(within)],
    ['Leaving', 'Withdrawal right', leave ? 'Any time no vote is open, with your share' : 'Not allowed'],
  ],
  keep: [
    ['Someone puts money in', 'Their share of the votes grows.', 'putIn'],
    ['Someone suggests a payment', 'The vote opens. Only one at a time.', 'suggest'],
    ['Enough of the money says yes', 'It passes right then, without waiting for the deadline.', 'voteYes'],
    ['Money is ready', 'Whoever was chosen takes it out.', 'withdraw'],
  ],
  breaks: [
    ['The vote runs out of time', 'It fails, and nothing is paid.', 'closeVote'],
    ...(leave
      ? [['Someone leaves', 'They take their part of what’s in the fund now, not what they first put in.', 'leave']]
      : []),
    ['One person put in most of the money', 'They can decide everything alone.', 'voteYes'],
    ['The fund is spent to zero', 'Nobody can add more. You’d start a new one.', 'putIn'],
  ],
  trust: ['Each other. A member can hold things up by opening vote after vote.'],
});

const random = dice => ({
  members: ['Ana', 'Ben', 'Cara', 'Dev'].slice(0, dice.int(2, 4)),
  need: dice.int(1, 9999),
  within: dice.days(10),
  ...(dice.chance(0.7) ? { leave: true } : {}),
});

export const club = { id: 'club', says, check, notes, restate, code, simulate, sheet, random };
