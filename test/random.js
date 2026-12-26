// A small seeded generator, so a failing case can be replayed.
export function rng(seed) { let a = seed >>> 0; const f = () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return { f, int: (lo, hi) => lo + Math.floor(f() * (hi - lo + 1)), pick: a => a[Math.floor(f() * a.length)] }; }
const PEOPLE = ['Ana', 'Ben', 'Cara', 'Dev', 'Elena Ruiz', 'the landlord', 'the agent', 'O’Neil'];
const WHEN = ['the design is approved', 'the site is live', 'the keys are handed over', 'the first draft arrives', 'the roof passes inspection', 'the files are delivered'];
export function randomDeal(r) {
  const p = [...PEOPLE].sort(() => r.f() - .5), asset = r.pick(['usd', 'eth']);
  const amt = () => String(BigInt(r.int(1, 99999)) * (asset === 'usd' ? r.pick([1n, 10n ** 4n, 10n ** 6n]) : r.pick([1n, 10n ** 14n, 10n ** 18n])));
  const payer = r.pick(['You', p[0]]), payee = p[1], kind = r.pick(['escrow', 'installments', 'vesting', 'split']), dur = (hi = 90) => ({ n: r.int(1, hi), unit: r.pick(['minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']) });
  if (kind === 'escrow') return { kind, payer, payee, approver: r.pick([payer, p[2], payee]), milestones: Array.from({ length: r.int(1, 5) }, () => ({ amount: amt(), when: r.pick(WHEN) })), refundAfter: dur(), asset };
  if (kind === 'installments') return { kind, payer, payee, amount: amt(), every: dur(6), count: r.int(1, 24), cancel: r.f() < .5, asset };
  if (kind === 'vesting') { const over = dur(48); return { kind, payer, payee, total: amt(), over, cliff: r.f() < .5 ? { n: r.int(1, over.n), unit: over.unit } : null, cancel: r.f() < .5, asset }; }
  const n = r.int(2, 6), names = p.slice(0, n);
  if (r.f() < .3) return { kind, asset, shares: names.map(to => ({ to, share: 1 })) };
  let left = 10000; const shares = names.map((to, i) => { const share = i === n - 1 ? left : r.int(1, left - (n - 1 - i)); left -= share; return { to, share }; });
  return { kind, asset, shares };
}
