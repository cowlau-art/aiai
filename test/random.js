// A small seeded generator, so a failing case can be replayed.
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { f, int: (lo, hi) => lo + Math.floor(f() * (hi - lo + 1)), pick: a => a[Math.floor(f() * a.length)] };
}
const PEOPLE = ['Ana', 'Ben', 'Cara', 'Dev', 'Elena Ruiz', 'the landlord', 'the agent', 'O’Neil'];
const WHEN = [
  'the design is approved',
  'the site is live',
  'the keys are handed over',
  'the first draft arrives',
  'the roof passes inspection',
  'the files are delivered',
];
export function randomDeal(r) {
  const p = [...PEOPLE].sort(() => r.f() - 0.5),
    asset = r.pick(['usd', 'eth']);
  const amt = () =>
    String(
      BigInt(r.int(1, 99999)) *
        (asset === 'usd' ? r.pick([1n, 10n ** 4n, 10n ** 6n]) : r.pick([1n, 10n ** 14n, 10n ** 18n])),
    );
  const payer = r.pick(['You', p[0]]),
    payee = p[1],
    kind = r.pick(['escrow', 'installments', 'vesting', 'split']),
    dur = (hi = 90) => ({
      n: r.int(1, hi),
      unit: r.pick(['minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']),
    });
  if (kind === 'escrow')
    return {
      kind,
      payer,
      payee,
      approver: r.pick([payer, p[2], payee]),
      milestones: Array.from({ length: r.int(1, 5) }, () => ({ amount: amt(), when: r.pick(WHEN) })),
      refundAfter: dur(),
      asset,
    };
  if (kind === 'installments')
    return { kind, payer, payee, amount: amt(), every: dur(6), count: r.int(1, 24), cancel: r.f() < 0.5, asset };
  if (kind === 'vesting') {
    const over = dur(48);
    return {
      kind,
      payer,
      payee,
      total: amt(),
      over,
      cliff: r.f() < 0.5 ? { n: r.int(1, over.n), unit: over.unit } : null,
      cancel: r.f() < 0.5,
      asset,
    };
  }
  const n = r.int(2, 6),
    names = p.slice(0, n);
  if (r.f() < 0.3) return { kind, asset, shares: names.map(to => ({ to, share: 1 })) };
  let left = 10000;
  const shares = names.map((to, i) => {
    const share = i === n - 1 ? left : r.int(1, left - (n - 1 - i));
    left -= share;
    return { to, share };
  });
  return { kind, asset, shares };
}
const NAMES = ['Cara', 'Dev', 'the inspector', 'Elena', 'Kim', 'Lee', 'You'];
export function randomProject(r) {
  let d;
  do d = randomDeal(r);
  while (d.kind !== 'escrow');
  d = {
    ...d,
    kind: 'project',
    payer: r.pick(['Ben', 'You']),
    payee: 'Ana',
    approver: r.pick(['Zed', 'Ben']),
    milestones: d.milestones.slice(0, 3),
    refundAfter: { n: r.int(5, 20), unit: 'day' },
  };
  const pick = NAMES.filter(x => x !== d.payer).sort(() => r.f() - 0.5),
    maybe = (k, f) => {
      if (r.f() < 0.6) d[k] = f();
    };
  maybe('votes', () => {
    const n = r.int(2, 4);
    return { need: r.int(1, n), who: pick.slice(0, n) };
  });
  if (d.votes) delete d.approver;
  maybe('late', () => {
    const rate = r.int(1, 4000);
    return {
      rate,
      every: { n: 1, unit: r.pick(['day', 'week']) },
      after: { n: r.int(1, 4), unit: 'day' },
      max: r.int(rate, 10000),
    };
  });
  maybe('weather', () => ({ max: r.int(1, 6) }));
  maybe('cost', () => ({ thing: r.pick(['steel', 'lumber']), over: r.int(0, 2000), max: r.int(1, 3000) }));
  maybe('hold', () => ({ part: r.int(1, 5000), for: { n: r.int(1, 3), unit: 'day' } }));
  maybe('judge', () => r.pick(NAMES.filter(x => x !== d.payer)));
  if (!d.votes && !d.late && !d.hold) d.judge ??= 'Kim';
  return d;
}
export function randomAgreement(r) {
  const c = (lo, hi) => r.int(lo, hi) * r.pick([1, 100]),
    low = c(0, 60),
    d = {
      size: { mw: r.int(1, 1000), fuel: r.pick(['wind', 'solar']), months: r.int(1, 4) },
      price: r.f() < 0.5 ? { low, high: low } : { low, high: low + c(0, 40) },
    },
    maybe = (k, f) => {
      if (r.f() < 0.55) d[k] = f();
    };
  maybe('stop', () => c(0, 50));
  maybe('cap', () => c(1, 100));
  maybe('most', () => r.int(1, 40));
  maybe('promise', () => ({ mwh: r.int(1, 200), rate: c(1, 90), cap: c(1, 9000) }));
  maybe('storm', () => true);
  maybe('dispute', () => r.int(1, 3));
  maybe('missing', () => r.int(1, 2));
  maybe('exit', () => ({ days: 1, fee: c(0, 5000) }));
  const amount = r.int(2, 900000) * r.pick([1, 10, 100]);
  d.margin = { amount, days: r.int(1, 2), min: r.int(1, amount) };
  return d;
}
