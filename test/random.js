// Random deals, from a small seeded generator so a failing case can be replayed.
export function rng(seed) {
  let state = seed >>> 0;
  // Mulberry32: a number from 0 up to 1.
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const int = (low, high) => low + Math.floor(next() * (high - low + 1));
  const pick = list => list[Math.floor(next() * list.length)];
  return {
    next,
    int,
    pick,
    chance: probability => next() < probability,
    shuffle: list => [...list].sort(() => next() - 0.5),
    // Amounts and times for the kinds in src/kinds/, from tiny to large.
    cash: () => String(BigInt(int(1, 999999)) * pick([1n, 10n ** 4n, 10n ** 6n])),
    coins: () => String(BigInt(int(1, 99999)) * pick([10n ** 9n, 10n ** 14n, 10n ** 16n])),
    days: high => ({ n: int(1, high), unit: pick(['hour', 'day']) }),
  };
}

// The same deal always gives the same text, whatever order its fields are in.
export const sortedJson = value =>
  JSON.stringify(value, (_key, field) =>
    field && typeof field === 'object' && !Array.isArray(field)
      ? Object.fromEntries(Object.entries(field).sort())
      : field,
  );

const PEOPLE = ['Ana', 'Ben', 'Cara', 'Dev', 'Elena Ruiz', 'the landlord', 'the agent', 'O’Neil'];
const CONDITIONS = [
  'the design is approved',
  'the site is live',
  'the keys are handed over',
  'the first draft arrives',
  'the roof passes inspection',
  'the files are delivered',
];
const UNITS = ['minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'];

export function randomDeal(dice) {
  const people = dice.shuffle(PEOPLE);
  const asset = dice.pick(['usd', 'eth']);
  const scales = asset === 'usd' ? [1n, 10n ** 4n, 10n ** 6n] : [1n, 10n ** 14n, 10n ** 18n];
  const amount = () => String(BigInt(dice.int(1, 99999)) * dice.pick(scales));
  const duration = (high = 90) => ({ n: dice.int(1, high), unit: dice.pick(UNITS) });
  const payer = dice.pick(['You', people[0]]);
  const payee = people[1];
  const kind = dice.pick(['escrow', 'installments', 'vesting', 'split']);
  if (kind === 'escrow')
    return {
      kind,
      payer,
      payee,
      approver: dice.pick([payer, people[2], payee]),
      milestones: Array.from({ length: dice.int(1, 5) }, () => ({
        amount: amount(),
        when: dice.pick(CONDITIONS),
      })),
      refundAfter: duration(),
      asset,
    };
  if (kind === 'installments')
    return {
      kind,
      payer,
      payee,
      amount: amount(),
      every: duration(6),
      count: dice.int(1, 24),
      cancel: dice.chance(0.5),
      asset,
    };
  if (kind === 'vesting') {
    const over = duration(48);
    return {
      kind,
      payer,
      payee,
      total: amount(),
      over,
      cliff: dice.chance(0.5) ? { n: dice.int(1, over.n), unit: over.unit } : null,
      cancel: dice.chance(0.5),
      asset,
    };
  }
  return { kind, asset, shares: randomShares(dice, people.slice(0, dice.int(2, 6))) };
}

function randomShares(dice, names) {
  if (dice.chance(0.3)) return names.map(to => ({ to, share: 1 }));
  let left = 10000;
  return names.map((to, i) => {
    const after = names.length - 1 - i; // everyone after this one still needs at least 0.01%
    const share = after === 0 ? left : dice.int(1, left - after);
    left -= share;
    return { to, share };
  });
}

const VOTERS = ['Cara', 'Dev', 'the inspector', 'Elena', 'Kim', 'Lee', 'You'];
export function randomProject(dice) {
  let escrow;
  do escrow = randomDeal(dice);
  while (escrow.kind !== 'escrow');
  const deal = {
    ...escrow,
    kind: 'project',
    payer: dice.pick(['Ben', 'You']),
    payee: 'Ana',
    approver: dice.pick(['Zed', 'Ben']),
    milestones: escrow.milestones.slice(0, 3),
    refundAfter: { n: dice.int(5, 20), unit: 'day' },
  };
  const others = VOTERS.filter(name => name !== deal.payer);
  const voters = dice.shuffle(others);
  const maybe = (clause, make) => {
    if (dice.chance(0.6)) deal[clause] = make();
  };
  maybe('votes', () => {
    const count = dice.int(2, 4);
    return { need: dice.int(1, count), who: voters.slice(0, count) };
  });
  if (deal.votes) delete deal.approver;
  maybe('late', () => {
    const rate = dice.int(1, 4000);
    return {
      rate,
      every: { n: 1, unit: dice.pick(['day', 'week']) },
      after: { n: dice.int(1, 4), unit: 'day' },
      max: dice.int(rate, 10000),
    };
  });
  maybe('weather', () => ({ max: dice.int(1, 6) }));
  maybe('cost', () => ({
    thing: dice.pick(['steel', 'lumber']),
    over: dice.int(0, 2000),
    max: dice.int(1, 3000),
  }));
  maybe('hold', () => ({ part: dice.int(1, 5000), for: { n: dice.int(1, 3), unit: 'day' } }));
  maybe('judge', () => dice.pick(others));
  if (!deal.votes && !deal.late && !deal.hold) deal.judge ??= 'Kim';
  return deal;
}

export function randomAgreement(dice) {
  const cents = (low, high) => dice.int(low, high) * dice.pick([1, 100]);
  const low = cents(0, 60);
  const deal = {
    size: { mw: dice.int(1, 1000), fuel: dice.pick(['wind', 'solar']), months: dice.int(1, 4) },
    price: { low, high: dice.chance(0.5) ? low : low + cents(0, 40) },
  };
  const maybe = (clause, make) => {
    if (dice.chance(0.55)) deal[clause] = make();
  };
  maybe('stop', () => cents(0, 50));
  maybe('cap', () => cents(1, 100));
  maybe('most', () => dice.int(1, 40));
  maybe('promise', () => ({ mwh: dice.int(1, 200), rate: cents(1, 90), cap: cents(1, 9000) }));
  maybe('storm', () => true);
  maybe('dispute', () => dice.int(1, 3));
  maybe('missing', () => dice.int(1, 2));
  maybe('exit', () => ({ days: 1, fee: cents(0, 5000) }));
  const amount = dice.int(2, 900000) * dice.pick([1, 10, 100]);
  deal.margin = { amount, days: dice.int(1, 2), min: dice.int(1, amount) };
  return deal;
}
