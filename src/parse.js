// Plain English in, a structured deal out. No language model: a small grammar that refuses what it doesn't
// understand. Every word has to be used by a rule or be harmless filler. Anything left over stops the build.
import { kindOf } from './kinds.js';
import { read } from './kinds/read.js';
import { extras, problems } from './project.js';
import { DUR, MONEY, UNIT, parseDuration, parseMoney, periodsIn, seconds } from './units.js';

const SELF = 'I|[Mm]e|[Yy]ou|[Ww]e|[Uu]s';
const NAME = `(?:(?:[Mm]y|[Tt]he|[Oo]ur)\\s+[a-z]+|(?!(?:Pay|Send|Give|Release|Vest|Split|Divide|Share|Refund|Return|Then|And|Or|If|When|Once|After|Every|Each|Otherwise|Cancel|Please|Never|Not|Do|Only|Also|Maybe|Even|No|ETH|USDC?)\\b)(?!\\w+(?:n’t|’ll|’re|’ve|’d)\\b)[A-Z][\\w’'-]*(?:\\s+(?!(?:ETH|USDC?)\\b)[A-Z][\\w’'-]*){0,2}|(?:${SELF})\\b)`;
const NAME_LIST = `(?:between|among|to|with)\\s+(${NAME}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)${NAME})*)`;
const splitNames = text => text.split(/\s*,\s*(?:and\s+)?|\s+and\s+/).map(person);
const FILLER = new Set(
  'a an and as at be by for from i in is it its just my of on or our please so that the then this to total up will with you we me us your each when once all money deal contract payment them her him otherwise amount'.split(
    ' ',
  ),
);
const UNKNOWN_WORDS = /[^\s|.,;:!?()“”"]+/g;

// The subject and the verb have to agree ("Ben pays", "I pay"), so "Never pay Ana" can't turn Never into the payer.
// The name lands in the first group for "Ben will pay" and in the second for "Ben pays".
const anyCase = verbs =>
  verbs
    .split('|')
    .map(verb => `[${verb[0].toUpperCase()}${verb[0]}]${verb.slice(1)}`)
    .join('|');
const subjectAnd = verbs =>
  `(?:(?:(?:${SELF})(?:’ll|\\s+will)?|(${NAME})\\s+will)\\s+(?:${verbs})|(${NAME})\\s+(?:${verbs})s|(?:${anyCase(verbs)}))`;

function person(text) {
  const name = text.trim();
  return new RegExp(`^(?:${SELF})$`).test(name) ? 'You' : name.replace(/^(my|the|our)\s+/i, 'the ');
}
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// Every character keeps its place here, so the page can highlight what was typed.
const tidy = input =>
  String(input)
    .normalize('NFKC')
    .replace(/'/g, '’')
    .replace(/[^\S\n]|\n/g, ' ');

// What's left of a condition when a refund was tacked onto it: “the video is edited, Ben gets”.
const CUT_OFF = /\b(?:(?:gets?|receives?|is|are|will)(?: an?| the)?|(?:gets?|receives?) (?:his|her|their|my))$/i;
export function parse(input) {
  const text = tidy(input);
  const kind = kindOf(text);
  if (kind) return read(kind, text);

  // The bigger clauses come out first. What's left has to be a complete deal by itself.
  const bigger = extras(text);
  if (!bigger.any) return parseSimple(text);
  const result = parseSimple(bigger.rest);
  const { deal, issues } = result;
  const { votes } = bigger.found;
  const refuse = text => issues.push({ level: 'error', text });
  if (votes) {
    const assumedApprover = issues.findIndex(issue => issue.text.startsWith('You didn’t say who approves'));
    if (assumedApprover >= 0) issues.splice(assumedApprover, 1);
  }
  bigger.issues.forEach(refuse);
  if (deal && deal.kind !== 'escrow') {
    refuse('Votes, penalties, holdbacks and judges only work with payments that wait for approval.');
  } else if (deal) {
    if (votes && /\b(?:approves?|signs? off|decides?|confirms?)\b\s*(?:[.;]|$)/.test(bigger.rest))
      refuse('Use either one approver or a vote, not both.');
    Object.assign(deal, bigger.found, { kind: 'project' });
    if (votes) delete deal.approver;
    if (deal.refundAfter) problems(deal).forEach(refuse);
  }
  const spans = [...result.spans, ...bigger.spans].sort((a, b) => a.start - b.start);
  return { deal, spans, issues, ok: !!deal && issues.every(issue => issue.level === 'assumed') };
}

// Works through a sentence. Each rule takes the words it understands, which are then blanked out with bars.
class Reader {
  constructor(text) {
    this.rest = text;
    this.spans = [];
    this.issues = [];
    this.assets = new Set();
  }
  say(level, text, fixes) {
    this.issues.push(fixes ? { level, text, fixes } : { level, text });
  }
  replace(start, end, filler) {
    this.rest = this.rest.slice(0, start) + filler.repeat(end - start) + this.rest.slice(end);
  }
  mark(start, end, type) {
    this.spans.push({ start, end, type });
    this.replace(start, end, '|');
  }
  take(pattern, type) {
    const match = new RegExp(pattern).exec(this.rest);
    if (match) this.mark(match.index, match.index + match[0].length, type);
    return match;
  }
  money(text) {
    const { asset, amount, error } = parseMoney(text);
    if (error) this.say('error', error);
    this.assets.add(asset);
    return amount || '0';
  }
  duration(text) {
    const duration = parseDuration(text);
    if (duration.n < 1) this.say('error', 'A length of time has to be at least one.');
    return duration;
  }
  // Words nobody took are errors. Neighbors are reported together.
  reportUnknownWords() {
    const unknown = [];
    for (const match of this.rest.matchAll(UNKNOWN_WORDS)) {
      const word = match[0];
      if (FILLER.has(word.toLowerCase())) continue;
      const start = match.index;
      const end = start + word.length;
      const previous = unknown.at(-1);
      if (previous && !this.rest.slice(previous.end, start).trim()) {
        previous.text += ' ' + word;
        previous.end = end;
      } else unknown.push({ text: word, end });
      this.spans.push({ start, end, type: 'unknown' });
    }
    for (const { text } of unknown)
      this.say('error', `I don’t know what to do with “${text}”. Reword it or take it out.`);
  }
  finish(deal) {
    if (deal && this.assets.size > 1)
      this.say('error', 'This mixes dollars and ETH. A contract here holds one currency.');
    this.reportUnknownWords();
    const { spans, issues } = this;
    spans.sort((a, b) => a.start - b.start);
    return { deal, spans, issues, ok: !!deal && issues.every(issue => issue.level === 'assumed') };
  }
}

function parseSimple(text) {
  const reader = new Reader(text);
  if (!text.trim() || text.length > 1200) {
    reader.say('error', text.trim() ? 'Keep it under 1,200 characters.' : 'Type a deal to start.');
    return { deal: null, spans: [], issues: reader.issues, ok: false };
  }
  const percentages = text.match(/%/g) || [];
  if (/\b(?:split|divide|share)\b/i.test(text) || percentages.length > 1) return parseSplit(reader);

  // These can stand anywhere, so they come out before the payment is read.
  const cancel = reader.take(
    `(?:(?:but|and)\\s+)?(?:(${NAME})\\s+(?:can|may)\\s+)?(?:[Cc]ancel|[Ss]top)(?:\\s+(?:it|this))?(?:\\s+(?:at\\s+)?any\\s?time|\\s+whenever)?\\b`,
    'cancel',
  );
  const refund = reader.take(
    `(?:(?:,\\s*)?(?:or|otherwise|and|then)\\s+)*(?:[Rr]efund|[Rr]eturn|[Gg]ive back|[Ss]end back)(?:\\s+(?:it|the rest|whatever is left|what is left|what’s left|the money|the balance|everything|to))*(?:\\s+(${NAME}))?(?:\\s+(?:it|the rest|whatever is left|the balance|the money))?\\s+(?:after|in|if (?:it(?:’s| is| isn’t)|they’re|they aren’t)?\\s?(?:not\\s)?(?:done|finished|approved|delivered)\\s+(?:in|within|after|by))\\s+(${DUR})`,
    'refund',
  );
  const signer = reader.take(
    `(?:^|(?<=[.;|]\\s*))(${NAME})\\s+(?:approves?|signs? off|decides?|confirms?)(?=\\s*(?:[.;|]|$))`,
    'approver',
  );
  const terms = {
    canCancel: !!cancel,
    canceller: cancel?.[1] && person(cancel[1]),
    refundTo: refund?.[1] && person(refund[1]),
    refundTime: refund?.[2],
    signer: signer && person(signer[1]),
  };
  return /\bvest/i.test(reader.rest) ? parseVesting(reader, terms) : parsePayment(reader, terms);
}

// ---- splits
function parseSplit(reader) {
  reader.take(
    `\\b(?:[Ss]plit|[Dd]ivide|[Ss]hare)(?:\\s+(?:every|each|any|all|the|incoming|payments?|money|sales?|revenue|income|proceeds|that|comes?|in))*`,
    'verb',
  );
  let shares;
  if (reader.take('\\b(?:equally|evenly)\\b', 'share')) {
    const list = reader.take(NAME_LIST, 'party');
    shares = list ? splitNames(list[1]).map(to => ({ to, share: 1 })) : [];
  } else {
    const ratio = reader.take(`(\\d+(?:\\s*\\/\\s*\\d+)+)`, 'share'); // 70/30
    shares = ratio ? readRatio(reader, ratio[1]) : readPercentages(reader);
    const sum = shares.reduce((total, { share }) => total + share, 0);
    if (shares.length && sum !== 10000) reader.say('error', `The shares add up to ${sum / 100}%, not 100%.`);
  }
  if (shares.length < 2)
    reader.say('error', 'A split needs at least two people, for example “60% to Ana and 40% to Ben”.');
  if (shares.length > 20) reader.say('error', 'A split here can have up to 20 people.');
  if (shares.some(({ share }) => share === 0)) reader.say('error', 'Nobody can have a 0% share.');
  if (new Set(shares.map(({ to }) => to.toLowerCase())).size < shares.length)
    reader.say('error', 'The same person appears twice in the split.');
  const currency = reader.take('\\b(?:in\\s+)?(?:(?:ETH|eth|ether|USDC?|dollars)\\b|\\$(?!\\s?\\d))', 'money');
  if (!currency) reader.say('assumed', 'You didn’t name a currency, so this splits digital dollars (USDC).');
  const asset = currency && /eth/i.test(currency[0]) ? 'eth' : 'usd';
  return reader.finish({ kind: 'split', asset, shares });
}

function readRatio(reader, ratio) {
  const list = reader.take(NAME_LIST, 'party');
  const names = list ? splitNames(list[1]) : [];
  const percents = ratio.split('/').map(Number);
  if (names.length === percents.length) return names.map((to, i) => ({ to, share: percents[i] * 100 }));
  reader.say('error', `There are ${percents.length} shares and ${names.length} names.`);
  return [];
}

function readPercentages(reader) {
  const PERCENT = '(\\d+(?:\\.\\d+)?)\\s?%';
  const found = [];
  const takeShare = () =>
    reader.take(`${PERCENT}\\s+(?:to|for|goes to)\\s+(${NAME})`, 'share') ||
    reader.take(`(${NAME})\\s+(?:gets?\\s+|takes?\\s+)?${PERCENT}`, 'share');
  for (let match = takeShare(); match; match = takeShare()) {
    const [percent, name] = /^\d/.test(match[1]) ? [match[1], match[2]] : [match[2], match[1]];
    const decimals = percent.split('.')[1] || '';
    if (decimals.length > 2) reader.say('error', `${percent}% is finer than the two decimal places I support.`);
    found.push({ at: match.index, to: person(name), share: Math.round(Number(percent) * 100) });
  }
  return found.sort((a, b) => a.at - b.at).map(({ to, share }) => ({ to, share }));
}

// ---- vesting
function parseVesting(reader, terms) {
  const cliff = reader.take(`(?:,?\\s*(?:with|after|and)\\s+)?(?:a\\s+)?(${DUR})\\s+cliff`, 'time');
  const over = reader.take(`over\\s+(${DUR})`, 'time');
  const grant = takeGrant(reader);
  if (!grant) {
    reader.say('error', 'Say who gets how much, for example “Vest $10,000 to Ana over 4 years”.');
    return reader.finish(null);
  }
  const deal = {
    kind: 'vesting',
    payer: grant.payer ? person(grant.payer) : 'You',
    payee: person(grant.payee),
    total: reader.money(grant.amount),
    over: over && reader.duration(over[1]),
    cliff: cliff ? reader.duration(cliff[1]) : null,
    cancel: terms.canCancel,
  };
  if (!over)
    reader.say('question', 'Over how long does it vest?', [
      { label: 'Over 1 year', append: ' over 1 year' },
      { label: 'Over 4 years', append: ' over 4 years' },
    ]);
  else if (cliff && seconds(deal.cliff) > seconds(deal.over))
    reader.say('error', 'The cliff is longer than the vesting period.');
  return finishDeal(reader, deal, terms);
}

function takeGrant(reader) {
  const VESTING = '(?:\\s*,?\\s*vesting)?';
  const amountFirst = reader.take(`\\b${subjectAnd('vest|give')}\\s+(${MONEY})\\s+to\\s+(${NAME})${VESTING}`, 'pay');
  if (amountFirst) {
    const [, future, present, amount, payee] = amountFirst;
    return { payer: future || present, payee, amount };
  }
  const nameFirst = reader.take(`\\b${subjectAnd('vest|give|pay')}\\s+(${NAME})\\s+(${MONEY})${VESTING}`, 'pay');
  if (!nameFirst) return null;
  const [, future, present, payee, amount] = nameFirst;
  return { payer: future || present, payee, amount };
}

// ---- payments: on a schedule, after a while, or when something happens
function parsePayment(reader, terms) {
  const sides = takeSides(reader);
  if (!sides) {
    reader.say(
      'error',
      'I need someone to pay, an amount and a reason, for example “Pay Ana $500 when the design is approved”.',
    );
    return reader.finish(null);
  }
  const payer = sides.payer ? person(sides.payer) : 'You';
  const payee = person(sides.payee);

  const schedule = readSchedule(reader);
  if (schedule)
    return finishDeal(reader, { kind: 'installments', payer, payee, ...schedule, cancel: terms.canCancel }, terms);

  const milestones = readMilestones(reader);
  if (!milestones.length) {
    while (reader.take(MONEY, 'pay')); // the amounts aren't the problem, so don't report them as unknown words
    reader.say('question', 'When should the money move?', [
      { label: 'When I approve the work', append: ' when the work is approved' },
      { label: 'After 30 days', append: ' after 30 days' },
    ]);
    return reader.finish(null);
  }
  if (milestones.length > 20) reader.say('error', 'A deal here can have up to 20 steps.');
  const approver = readApprover(reader, milestones, { payer, payee, signer: terms.signer });
  const { refundTo, refundTime } = terms;
  if (refundTo && !same(refundTo, payer)) reader.say('error', `A refund goes back to whoever paid, which is ${payer}.`);
  if (!refundTime)
    reader.say('question', 'What if it’s never approved? Without a refund date the money could be stuck forever.', [
      { label: 'Refund after 30 days', append: '. Refund after 30 days' },
      { label: 'Refund after 90 days', append: '. Refund after 90 days' },
    ]);
  if (terms.canCancel)
    reader.say('error', 'Cancelling early only works for scheduled payments and vesting. Here, use a refund date.');
  const refundAfter = refundTime ? reader.duration(refundTime) : null;
  return finishDeal(reader, { kind: 'escrow', payer, payee, approver, milestones, refundAfter }, terms);
}

// Takes "Ben pays Ana" and leaves the amount for the next rule. In "Ben pays $500 to Ana" the amount is in the middle,
// so it stays and the words on both sides of it go.
function takeSides(reader) {
  const verbs = subjectAnd('pay|send|give|release');
  const nameFirst = reader.take(`\\b${verbs}\\s+(${NAME})(?=\\s+${MONEY})`, 'pay');
  if (nameFirst) return { payer: nameFirst[1] || nameFirst[2], payee: nameFirst[3] };

  const amountFirst = new RegExp(`\\b${verbs}\\s+(${MONEY})\\s+to\\s+(${NAME})`).exec(reader.rest);
  if (!amountFirst) return null;
  const [all, future, present, amount, payee] = amountFirst;
  const start = amountFirst.index;
  const end = start + all.length;
  const amountStart = start + all.indexOf(amount);
  const toStart = end - payee.length - 'to '.length;
  reader.mark(start, amountStart, 'pay');
  reader.mark(toStart, end, 'pay');
  // Blank and not barred, so the amount is followed directly by its condition: "$500 ______ when it's done".
  reader.replace(toStart, end, ' ');
  return { payer: future || present, payee };
}

const PERIOD_WORDS = { daily: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' };
function readSchedule(reader) {
  const repeating = reader.take(
    `(${MONEY})\\s*(?:(?:every|each|per|a)\\s+((?:\\d+|two|three|four|six)\\s+)?(${UNIT})s?\\b|(daily|weekly|monthly|quarterly|yearly)\\b)`,
    'pay',
  );
  if (!repeating) {
    const once = reader.take(`(${MONEY})\\s+(?:after|in)\\s+(${DUR})(?=\\s*(?:[.;|]|$))`, 'pay');
    return once && { amount: reader.money(once[1]), every: reader.duration(once[2]), count: 1 };
  }
  const [, amountText, number = '1', unit, periodWord] = repeating;
  const every = unit ? reader.duration(`${number.trim()} ${unit}`) : { n: 1, unit: PERIOD_WORDS[periodWord] };
  const amount = reader.money(amountText);
  const count = readCount(reader, every);
  if (count !== null && (count < 1 || count > 1000))
    reader.say('error', 'The number of payments has to be between 1 and 1,000.');
  return { amount, every, count };
}
function readCount(reader, every) {
  const times = reader.take('(\\d+)\\s+times\\b', 'time');
  if (times) return Number(times[1]);
  const span = reader.take(`for\\s+(${DUR})`, 'time');
  if (span) {
    const count = periodsIn(reader.duration(span[1]), every);
    if (count === null) reader.say('error', 'That length of time isn’t a whole number of payments.');
    return count;
  }
  reader.say('question', 'For how long? The contract has to hold all the money up front.', [
    { label: 'For 6 payments', append: ' 6 times' },
    { label: 'For 12 payments', append: ' 12 times' },
  ]);
  return null;
}

// The start of another payment: ", then pay her another $1,500".
const NEXT_PAYMENT = `(?:\\s*,)?\\s*(?:and\\s+)?(?:then\\s+)?(?:(?:pay|send)\\s+)?(?:(?:her|him|them)\\s+)?(?:another\\s+)?${MONEY}`;
// An amount and its condition, which runs until the next payment or the end of the sentence.
const MILESTONE = `(${MONEY})\\s+(?:when|once|if|upon|as soon as|after)\\s+((?:(?!${NEXT_PAYMENT}|[;|]|\\.(?:\\s|$)).)+)`;

function readMilestones(reader) {
  const found = [];
  const takeStep = () => reader.take(MILESTONE, 'step');
  for (let step = takeStep(); step; step = takeStep()) {
    const end = step.index + step[0].length;
    const next = new RegExp(`^${NEXT_PAYMENT}`).exec(reader.rest.slice(end));
    const when = step[2]
      .trim()
      .replace(/[\s,]+$/, '')
      .replace(/\s*,?\s*\b(?:and|or|then)$/, '');
    checkCondition(reader, when, !!next);
    found.push({ at: step.index, amount: reader.money(step[1]), when });
    if (next) {
      const leadIn = next[0].search(new RegExp(MONEY)); // ", then pay her" before the next amount
      reader.replace(end, end + leadIn, ' ');
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ amount, when }) => ({ amount, when }));
}

function checkCondition(reader, when, hasNext) {
  const namesSomeoneElse = `(?:\\b(?:pay|send|give)\\b.*|(?:,|\\band|\\bthen)\\s+${NAME})$`;
  if (CUT_OFF.test(when))
    reader.say(
      'error',
      `“${when}” stops in the middle. If the last part is about a refund, give it its own sentence, like “Refund me after 30 days”.`,
    );
  else if (new RegExp(`${MONEY}|%`).test(when))
    reader.say('error', `“${when}” has another amount inside it. Give each payment its own amount and condition.`);
  else if (hasNext && new RegExp(namesSomeoneElse).test(when))
    reader.say('error', 'Each contract here pays one person. Write a second deal for the second person.');
  else if (new RegExp(DUR, 'i').test(when))
    reader.say(
      'error',
      `“${when}” has a time limit inside the condition. Put it in the refund instead, like “refund after 30 days”.`,
    );
  if (/\b(?:unless|except)\b/i.test(when))
    reader.say(
      'error',
      `“${when}” has an exception in it. Write the condition as one thing that is either true or not.`,
    );
  if (when.length > 160) reader.say('error', 'Keep each condition under 160 characters.');
}

// The approver can have a sentence of their own, or be named in a condition: "when Cara signs off", "approved by Cara".
function readApprover(reader, milestones, { payer, payee, signer }) {
  const inConditions = milestones
    .map(
      ({ when }) =>
        new RegExp(`\\bby\\s+(${NAME})`).exec(when) ||
        new RegExp(`^(${NAME})\\s+(?:approves?|signs?|confirms?|accepts?|says?)\\b`).exec(when),
    )
    .filter(Boolean)
    .map(match => person(match[1]));
  const named = [...(signer ? [signer] : []), ...inConditions];
  if (new Set(named.map(name => name.toLowerCase())).size > 1)
    reader.say('error', 'More than one person is named as the approver. Each contract here has one.');
  const approver = named[0] || payer;
  if (!named.length)
    reader.say(
      'assumed',
      `You didn’t say who approves, so ${payer === 'You' ? 'you do' : payer + ' does'}. To change it, add “Cara approves.”`,
    );
  if (same(approver, payee))
    reader.say(
      'assumed',
      `${payee === 'You' ? 'You approve your' : payee + ' approves their'} own payment. Make sure you mean that.`,
    );
  return approver;
}

// ---- checks for everything but splits
function finishDeal(reader, deal, { canCancel, canceller, refundTime, signer }) {
  if (same(deal.payer, deal.payee)) reader.say('error', 'The payer and the person being paid are the same.');
  if (deal.kind !== 'escrow') {
    if (refundTime)
      reader.say('error', 'A refund date only works with payments that wait for approval. Here, say “I can cancel”.');
    if (signer) reader.say('error', 'Nobody approves this kind of deal: it pays by the clock.');
    if (canceller && !same(canceller, deal.payer))
      reader.say('error', `Only the payer can cancel here, which is ${deal.payer}.`);
    if (!canCancel) reader.say('assumed', 'You didn’t mention cancelling, so nobody can stop it early.');
  }
  const durations = [deal.every, deal.over, deal.cliff, deal.refundAfter];
  if (durations.some(duration => duration && /month|quarter|year/.test(duration.unit)))
    reader.say('assumed', 'The contract counts a month as 30 days, a quarter as 90 and a year as 365.');
  return reader.finish({ ...deal, asset: [...reader.assets][0] || 'usd' });
}
