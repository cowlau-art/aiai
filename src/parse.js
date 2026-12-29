// Plain English in, a structured deal out. No language model: a small grammar that refuses what it doesn't
// understand. Every word has to be used by a rule or be harmless filler. Anything left over stops the build.
import { kindOf } from './kinds.js';
import { read } from './shared.js';
import { extras, problems } from './project.js';
import { DUR, MONEY, UNIT, parseDuration, parseMoney, periodsIn } from './units.js';

const SELF = 'I|[Mm]e|[Yy]ou|[Ww]e|[Uu]s';
const NAME = `(?:(?:[Mm]y|[Tt]he|[Oo]ur)\\s+[a-z]+|(?!(?:Pay|Send|Give|Release|Vest|Split|Divide|Share|Refund|Return|Then|And|Or|If|When|Once|After|Every|Each|Otherwise|Cancel|Please|Never|Not|Do|Only|Also|Maybe|Even|No|ETH|USDC?)\\b)(?!\\w+(?:n’t|’ll|’re|’ve|’d)\\b)[A-Z][\\w’'-]*(?:\\s+(?!(?:ETH|USDC?)\\b)[A-Z][\\w’'-]*){0,2}|(?:${SELF})\\b)`;
const FILLER = new Set(
  'a an and as at be by for from i in is it its just my of on or our please so that the then this to total up will with you we me us your each when once all money deal contract payment them her him otherwise amount'.split(
    ' ',
  ),
);

// The subject and the verb have to agree ("Ben pays", "I pay"), so "Never pay Ana" can't turn Never into the payer.
const SUBJ = verbs =>
  `(?:(?:(?:${SELF})(?:’ll|\\s+will)?|(${NAME})\\s+will)\\s+(?:${verbs})|(${NAME})\\s+(?:${verbs})s|(?:${cap(verbs)}))`;
const cap = verbs =>
  verbs
    .split('|')
    .map(x => `[${x[0].toUpperCase()}${x[0]}]${x.slice(1)}`)
    .join('|');
const person = s =>
  new RegExp(`^(?:${SELF})$`).test(s.trim()) ? 'You' : s.trim().replace(/^(my|the|our)\s+/i, 'the ');
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const tidy = input =>
  String(input)
    .normalize('NFKC')
    .replace(/'/g, '’')
    .replace(/[^\S\n]|\n/g, ' ');
// The bigger clauses come out first. What's left has to be a complete deal by itself.
export function parse(input) {
  const kind = kindOf(tidy(input));
  if (kind) return read(kind, tidy(input));
  const x = extras(tidy(input));
  if (!x.any) return base(input);
  const r = base(x.rest),
    spans = [...r.spans, ...x.spans].sort((a, b) => a.start - b.start),
    add = t => r.issues.push({ level: 'error', text: t });
  if (x.found.votes) r.issues = r.issues.filter(i => !/^You didn’t say who approves/.test(i.text));
  x.issues.forEach(add);
  if (r.deal && r.deal.kind !== 'escrow')
    add('Votes, penalties, holdbacks and judges only work with payments that wait for approval.');
  else if (r.deal) {
    if (x.found.votes && /\b(?:approves?|signs? off|decides?|confirms?)\b\s*(?:[.;]|$)/.test(x.rest))
      add('Use either one approver or a vote, not both.');
    r.deal = { ...r.deal, kind: 'project', ...x.found };
    if (x.found.votes) delete r.deal.approver;
    if (r.deal.refundAfter) problems(r.deal).forEach(add);
  }
  return { ...r, spans, ok: !!r.deal && !r.issues.some(i => i.level !== 'assumed') };
}
function base(input) {
  const text = tidy(input);
  let rest = text;
  const spans = [],
    issues = [];
  const say = (level, t, fixes) => issues.push(fixes ? { level, text: t, fixes } : { level, text: t });
  const mark = (at, s, type) => {
    spans.push({ start: at, end: at + s.length, type });
    rest = rest.slice(0, at) + '|'.repeat(s.length) + rest.slice(at + s.length);
  };
  const take = (src, type, flags = '') => {
    const m = new RegExp(src, flags).exec(rest);
    if (m) mark(m.index, m[0], type);
    return m;
  };
  const money = s => {
    const r = parseMoney(s);
    if (r.error) say('error', r.error);
    assets.add(r.asset);
    return r.amount || '0';
  };
  const assets = new Set();
  const duration = s => {
    const d = parseDuration(s);
    if (d.n < 1) say('error', 'A length of time has to be at least one.');
    return d;
  };
  const done = deal => {
    if (deal && assets.size > 1) say('error', 'This mixes dollars and ETH. A contract here holds one currency.');
    for (const m of rest.matchAll(/[^\s|.,;:!?()“”"]+/g)) {
      if (FILLER.has(m[0].toLowerCase())) continue;
      const prev = issues.at(-1);
      if (prev?.word && !/[^\s|]/.test(rest.slice(prev.to, m.index).replace(/\|/g, 'x'))) {
        prev.word += ' ' + m[0];
        prev.to = m.index + m[0].length;
      } else issues.push({ level: 'error', word: m[0], to: m.index + m[0].length });
      spans.push({ start: m.index, end: m.index + m[0].length, type: 'unknown' });
    }
    const list = issues.map(i =>
      i.word ? { level: 'error', text: `I don’t know what to do with “${i.word}”. Reword it or take it out.` } : i,
    );
    spans.sort((a, b) => a.start - b.start);
    return { deal, spans, issues: list, ok: !!deal && !list.some(i => i.level !== 'assumed') };
  };

  if (!text.trim())
    return { deal: null, spans, issues: [{ level: 'error', text: 'Type a deal to start.' }], ok: false };
  if (text.length > 1200)
    return { deal: null, spans, issues: [{ level: 'error', text: 'Keep it under 1,200 characters.' }], ok: false };

  // ---- split
  if (/\b(?:split|divide|share)\b/i.test(text) || (text.match(/%/g) || []).length > 1) {
    take(
      `\\b(?:[Ss]plit|[Dd]ivide|[Ss]hare)(?:\\s+(?:every|each|any|all|the|incoming|payments?|money|sales?|revenue|income|proceeds|that|comes?|in))*`,
      'verb',
    );
    let shares = [];
    const even = take('\\b(?:equally|evenly)\\b', 'share');
    if (even) {
      const list = take(
        `(?:between|among|to|with)\\s+(${NAME}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)${NAME})*)`,
        'party',
      );
      if (list) shares = list[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+/).map(n => ({ to: person(n), share: 1 }));
    } else {
      const ratio = take(`(\\d+(?:\\s*\\/\\s*\\d+)+)`, 'share');
      if (ratio) {
        const list = take(
          `(?:between|among|to|with)\\s+(${NAME}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)${NAME})*)`,
          'party',
        );
        const who = list ? list[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+/) : [],
          pct = ratio[1].split('/').map(Number);
        if (who.length === pct.length) shares = who.map((n, i) => ({ to: person(n), share: pct[i] * 100 }));
        else say('error', `There are ${pct.length} shares and ${who.length} names.`);
      } else {
        const p = '(\\d+(?:\\.\\d+)?)\\s?%';
        let m;
        while (
          (m = take(`${p}\\s+(?:to|for|goes to)\\s+(${NAME})`, 'share')) ||
          (m = take(`(${NAME})\\s+(?:gets?\\s+|takes?\\s+)?${p}`, 'share'))
        ) {
          const [pct, who] = /^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
          if ((pct.split('.')[1] || '').length > 2)
            say('error', `${pct}% is finer than the two decimal places I support.`);
          shares.push({ to: person(who), share: Math.round(Number(pct) * 100), at: spans.at(-1).start });
        }
        shares = shares.sort((a, b) => a.at - b.at).map(({ to, share }) => ({ to, share }));
      }
      const sum = shares.reduce((a, s) => a + s.share, 0);
      if (shares.length && sum !== 10000) say('error', `The shares add up to ${sum / 100}%, not 100%.`);
    }
    if (shares.length < 2) say('error', 'A split needs at least two people, for example “60% to Ana and 40% to Ben”.');
    if (shares.length > 20) say('error', 'A split here can have up to 20 people.');
    if (shares.some(s => s.share === 0)) say('error', 'Nobody can have a 0% share.');
    if (new Set(shares.map(s => s.to.toLowerCase())).size < shares.length)
      say('error', 'The same person appears twice in the split.');
    const cur = take('\\b(?:in\\s+)?(?:(?:ETH|eth|ether|USDC?|dollars)\\b|\\$(?!\\s?\\d))', 'money');
    if (!cur) say('assumed', 'You didn’t name a currency, so this splits digital dollars (USDC).');
    return done({ kind: 'split', asset: cur && /eth/i.test(cur[0]) ? 'eth' : 'usd', shares });
  }

  // ---- who pays whom
  const cancel = take(
    `(?:(?:but|and)\\s+)?(?:(${NAME})\\s+(?:can|may)\\s+)?(?:[Cc]ancel|[Ss]top)(?:\\s+(?:it|this))?(?:\\s+(?:at\\s+)?any\\s?time|\\s+whenever)?\\b`,
    'cancel',
  );
  const refund = take(
    `(?:(?:,\\s*)?(?:or|otherwise|and|then)\\s+)*(?:[Rr]efund|[Rr]eturn|[Gg]ive back|[Ss]end back)(?:\\s+(?:it|the rest|whatever is left|what is left|what’s left|the money|the balance|everything|to))*(?:\\s+(${NAME}))?(?:\\s+(?:it|the rest|whatever is left|the balance|the money))?\\s+(?:after|in|if (?:it(?:’s| is| isn’t)|they’re|they aren’t)?\\s?(?:not\\s)?(?:done|finished|approved|delivered)\\s+(?:in|within|after|by))\\s+(${DUR})`,
    'refund',
  );
  const signer = take(
    `(?:^|(?<=[.;|]\\s*))(${NAME})\\s+(?:approves?|signs? off|decides?|confirms?)(?=\\s*(?:[.;|]|$))`,
    'approver',
  );

  // ---- vesting
  if (/\bvest/i.test(rest)) {
    const cliff = take(`(?:,?\\s*(?:with|after|and)\\s+)?(?:a\\s+)?(${DUR})\\s+cliff`, 'time');
    const over = take(`over\\s+(${DUR})`, 'time');
    let m = take(`\\b${SUBJ('vest|give')}\\s+(${MONEY})\\s+to\\s+(${NAME})(?:\\s*,?\\s*vesting)?`, 'pay'),
      who = m && [m[1] || m[2], m[4], m[3]];
    if (!m && (m = take(`\\b${SUBJ('vest|give|pay')}\\s+(${NAME})\\s+(${MONEY})(?:\\s*,?\\s*vesting)?`, 'pay')))
      who = [m[1] || m[2], m[3], m[4]];
    if (!m) {
      say('error', 'Say who gets how much, for example “Vest $10,000 to Ana over 4 years”.');
      return done(null);
    }
    const deal = {
      kind: 'vesting',
      payer: who[0] ? person(who[0]) : 'You',
      payee: person(who[1]),
      total: money(who[2]),
      over: over && duration(over[1]),
      cliff: cliff ? duration(cliff[1]) : null,
      cancel: !!cancel,
    };
    if (!over)
      say('question', 'Over how long does it vest?', [
        { label: 'Over 1 year', append: ' over 1 year' },
        { label: 'Over 4 years', append: ' over 4 years' },
      ]);
    else if (cliff && periodCompare(deal.cliff, deal.over) > 0)
      say('error', 'The cliff is longer than the vesting period.');
    return finish(deal);
  }

  // ---- payments
  let head = take(`\\b${SUBJ('pay|send|give|release')}\\s+(${NAME})(?=\\s+${MONEY})`, 'pay'),
    payer = head?.[1] || head?.[2],
    payee = head?.[3];
  if (!head) {
    const m = new RegExp(`\\b${SUBJ('pay|send|give|release')}\\s+(${MONEY})\\s+to\\s+(${NAME})`).exec(rest);
    if (m) {
      // rewrite “$500 to Ana” as “$500 ______” so the rules below see an amount followed by its condition
      const cut = m.index + m[0].indexOf(m[3]);
      head = m;
      payer = m[1] || m[2];
      payee = m[4];
      const to = m.index + m[0].length - m[4].length - 3;
      spans.push({ start: m.index, end: cut, type: 'pay' }, { start: to, end: m.index + m[0].length, type: 'pay' });
      rest =
        rest.slice(0, m.index) +
        '|'.repeat(cut - m.index) +
        rest.slice(cut, to) +
        ' '.repeat(m.index + m[0].length - to) +
        rest.slice(m.index + m[0].length);
    }
  }
  if (!head) {
    say(
      'error',
      'I need someone to pay, an amount and a reason, for example “Pay Ana $500 when the design is approved”.',
    );
    return done(null);
  }
  payer = payer ? person(payer) : 'You';
  payee = person(payee);

  // on a schedule
  const each = take(
    `(${MONEY})\\s*(?:(?:every|each|per|a)\\s+((?:\\d+|two|three|four|six)\\s+)?(${UNIT})s?\\b|(daily|weekly|monthly|quarterly|yearly)\\b)`,
    'pay',
  );
  if (each) {
    const every = each[3]
      ? duration(`${(each[2] || '1').trim()} ${each[3]}`)
      : {
          n: 1,
          unit: { daily: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' }[each[4]],
        };
    const amount = money(each[1]);
    const times = take('(\\d+)\\s+times\\b', 'time'),
      span = !times && take(`for\\s+(${DUR})`, 'time');
    const count = times ? Number(times[1]) : span ? periodsIn(duration(span[1]), every) : null;
    if (span && count === null) say('error', 'That length of time isn’t a whole number of payments.');
    if (!times && !span)
      say('question', 'For how long? The contract has to hold all the money up front.', [
        { label: 'For 6 payments', append: ' 6 times' },
        { label: 'For 12 payments', append: ' 12 times' },
      ]);
    if (count !== null && (count < 1 || count > 1000))
      say('error', 'The number of payments has to be between 1 and 1,000.');
    return finish({ kind: 'installments', payer, payee, amount, every, count, cancel: !!cancel });
  }
  const later = take(`(${MONEY})\\s+(?:after|in)\\s+(${DUR})(?=\\s*(?:[.;|]|$))`, 'pay');
  if (later)
    return finish({
      kind: 'installments',
      payer,
      payee,
      amount: money(later[1]),
      every: duration(later[2]),
      count: 1,
      cancel: !!cancel,
    });

  // when something happens
  const next = `(?:\\s*,)?\\s*(?:and\\s+)?(?:then\\s+)?(?:(?:pay|send)\\s+)?(?:(?:her|him|them)\\s+)?(?:another\\s+)?${MONEY}`;
  const step = `(${MONEY})\\s+(?:when|once|if|upon|as soon as|after)\\s+((?:(?!${next}|[;|]|\\.(?:\\s|$)).)+)`;
  const milestones = [];
  let m;
  while ((m = take(step, 'step'))) {
    const when = m[2]
      .trim()
      .replace(/[\s,]+$/, '')
      .replace(/\s*,?\s*\b(?:and|or|then)$/, '');
    const more = new RegExp(`^${next}`).test(rest.slice(m.index + m[0].length));
    if (new RegExp(`${MONEY}|%`).test(when))
      say('error', `“${when}” has another amount inside it. Give each payment its own amount and condition.`);
    else if (more && new RegExp(`(?:\\b(?:pay|send|give)\\b.*|(?:,|\\band|\\bthen)\\s+${NAME})$`).test(when))
      say('error', 'Each contract here pays one person. Write a second deal for the second person.');
    else if (new RegExp(DUR, 'i').test(when))
      say(
        'error',
        `“${when}” has a time limit inside the condition. Put it in the refund instead, like “refund after 30 days”.`,
      );
    if (/\b(?:unless|except)\b/i.test(when))
      say('error', `“${when}” has an exception in it. Write the condition as one thing that is either true or not.`);
    if (when.length > 160) say('error', 'Keep each condition under 160 characters.');
    milestones.push({ amount: money(m[1]), when, at: m.index });
    if (more) {
      const j = new RegExp(`^${next}`).exec(rest.slice(m.index + m[0].length)),
        lead = j[0].slice(0, j[0].search(new RegExp(MONEY)));
      rest =
        rest.slice(0, m.index + m[0].length) +
        ' '.repeat(lead.length) +
        rest.slice(m.index + m[0].length + lead.length);
    }
  }
  if (!milestones.length) {
    while (take(MONEY, 'pay'));
    say('question', 'When should the money move?', [
      { label: 'When I approve the work', append: ' when the work is approved' },
      { label: 'After 30 days', append: ' after 30 days' },
    ]);
    return done(null);
  }
  if (milestones.length > 20) say('error', 'A deal here can have up to 20 steps.');
  milestones.sort((a, b) => a.at - b.at).forEach(s => delete s.at);

  const inside = [];
  for (const s of milestones) {
    const a =
      new RegExp(`\\bby\\s+(${NAME})`).exec(s.when) ||
      new RegExp(`^(${NAME})\\s+(?:approves?|signs?|confirms?|accepts?|says?)\\b`).exec(s.when);
    if (a) inside.push(person(a[1]));
  }
  const named = [...new Set([...(signer ? [person(signer[1])] : []), ...inside].map(n => n.toLowerCase()))];
  if (named.length > 1) say('error', 'More than one person is named as the approver. Each contract here has one.');
  const approver = signer ? person(signer[1]) : inside[0] || payer;
  if (!named.length)
    say(
      'assumed',
      `You didn’t say who approves, so ${payer === 'You' ? 'you do' : payer + ' does'}. To change it, add “Cara approves.”`,
    );
  if (same(approver, payee))
    say(
      'assumed',
      `${payee === 'You' ? 'You approve your' : payee + ' approves their'} own payment. Make sure you mean that.`,
    );
  if (refund?.[1] && !same(person(refund[1]), payer))
    say('error', `A refund goes back to whoever paid, which is ${payer}.`);
  if (!refund)
    say('question', 'What if it’s never approved? Without a refund date the money could be stuck forever.', [
      { label: 'Refund after 30 days', append: '. Refund after 30 days' },
      { label: 'Refund after 90 days', append: '. Refund after 90 days' },
    ]);
  if (cancel) say('error', 'Cancelling early only works for scheduled payments and vesting. Here, use a refund date.');
  return finish({ kind: 'escrow', payer, payee, approver, milestones, refundAfter: refund && duration(refund[2]) });

  function finish(deal) {
    if (same(deal.payer, deal.payee)) say('error', 'The payer and the person being paid are the same.');
    if (deal.kind !== 'escrow') {
      if (refund)
        say('error', 'A refund date only works with payments that wait for approval. Here, say “I can cancel”.');
      if (signer) say('error', 'Nobody approves this kind of deal: it pays by the clock.');
      if (cancel?.[1] && !same(person(cancel[1]), deal.payer))
        say('error', `Only the payer can cancel here, which is ${deal.payer}.`);
      if (!cancel) say('assumed', 'You didn’t mention cancelling, so nobody can stop it early.');
    }
    if ([deal.every, deal.over, deal.cliff, deal.refundAfter].some(d => d && /month|quarter|year/.test(d.unit)))
      say('assumed', 'The contract counts a month as 30 days, a quarter as 90 and a year as 365.');
    return done({ ...deal, asset: [...assets][0] || 'usd' });
  }
}
import { seconds } from './units.js';
const periodCompare = (a, b) => seconds(a) - seconds(b);
