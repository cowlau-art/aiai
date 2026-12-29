// 2019: intents and slots.
//
// How most chatbots worked before large language models, in tools like Dialogflow and Rasa. A small classifier trained on
// a few dozen example phrases picks one of the things the bot can do. Hand-written patterns then look for each detail, and
// the bot asks for whatever it didn't find, always in the same order. It knows four kinds of deal and nothing else.
//
// Written in 2026 to show the technique. It is not the startup's original code.

const EXAMPLES = {
  approval: [
    'pay ana 500 when the logo is done',
    'pay him once the work is finished',
    'hold the money until the site is live',
    'i want to pay a designer when i approve the design',
    'release payment after the job is complete',
    'pay the contractor when the roof is on',
    'escrow 2000 dollars until delivery',
  ],
  schedule: [
    'pay my coach 300 every month',
    'pay rent of 900 each month for a year',
    'send ana 50 a week for 10 weeks',
    'monthly payments of 200',
    'pay a retainer every month',
    'recurring payment every week',
  ],
  vesting: [
    'vest 10000 tokens over 4 years',
    'give my cofounder shares over four years with a one year cliff',
    'token vesting for the team',
    'equity that vests over time',
    'release shares over 3 years',
  ],
  split: [
    'split every sale between ana and ben',
    'split revenue 60 40',
    'split sales 70 to me and 30 to my partner',
    'divide the money equally between us',
    'share the royalties between the band',
    'everyone gets an equal share',
  ],
  greeting: ['hi', 'hello', 'hey there', 'good morning'],
  help: ['help', 'what can you do', 'what is this', 'what is a smart contract', 'how does this work'],
};

const words = text => text.toLowerCase().match(/[a-z]+/g) || [];

// Naive Bayes over single words, with add-one smoothing.
function train(examples) {
  const vocabulary = new Set(Object.values(examples).flat().flatMap(words));
  return Object.entries(examples).map(([intent, phrases]) => {
    const all = phrases.flatMap(words);
    const count = word => all.filter(w => w === word).length;
    return {
      intent,
      score: word => Math.log((count(word) + 1) / (all.length + vocabulary.size)),
      knows: word => vocabulary.has(word),
    };
  });
}
const model = train(EXAMPLES);

export function classify(text) {
  const known = words(text).filter(word => model[0].knows(word));
  if (!known.length) return { intent: 'unknown', confidence: 0 };
  const logs = model.map(m => known.reduce((sum, word) => sum + m.score(word), 0));
  const top = Math.max(...logs);
  const total = logs.reduce((sum, log) => sum + Math.exp(log - top), 0);
  return { intent: model[logs.indexOf(top)].intent, confidence: 1 / total };
}

// Words that often follow "pay" or "to" but aren't anyone's name.
const NOT_A_NAME = /^(me|him|her|them|the|a|an|my|for|when|once|every|each|it|us|pay|do|be|get|money|rent)$/;
const capital = name => name[0].toUpperCase() + name.slice(1).toLowerCase();

export function findMoney(text) {
  const eth = /(\d+(?:\.\d+)?)\s*eth\b/i.exec(text);
  if (eth) return `${eth[1]} ETH`;
  const dollars = /\$\s?(\d[\d,]*)(k)?|\b(\d[\d,]*)(k)?\s*(?:dollars|bucks|usd)?\b/i.exec(text);
  if (!dollars) return null;
  const amount = Number((dollars[1] || dollars[3]).replace(/,/g, '')) * (dollars[2] || dollars[4] ? 1000 : 1);
  return `$${amount.toLocaleString('en-US')}`;
}
export function findPerson(text) {
  const role = /\b(?:pay|paying|hire|hiring|to)\s+(?:my|the|a)\s+([a-z]+)/i.exec(text);
  if (role) return `the ${role[1].toLowerCase()}`;
  for (const [, name] of text.matchAll(/\b(?:pay|paying|hire|hiring|to|give|send)\s+([a-z]+)/gi)) {
    if (!NOT_A_NAME.test(name.toLowerCase())) return capital(name);
  }
  return null;
}
const findCondition = text => /\b(?:when|once|until)\s+([a-z][^,.]*)/i.exec(text)?.[1].trim() ?? null;
const findRefund = text =>
  /(?:refund|back)[^.]*?(\d+)\s*days?|(\d+)\s*days?[^.]*(?:refund|back)/i.exec(text)?.slice(1).find(Boolean) ?? null;
const findPeriod = text =>
  /\b(?:every|each|a|per)\s+(day|week|month)\b/i.exec(text)?.[1].toLowerCase() ??
  (/monthly/i.test(text) ? 'month' : /weekly/i.test(text) ? 'week' : null);
const findCount = text =>
  /\bfor\s+(\d+)\s+(?:days|weeks|months|times)|(\d+)\s+times/i.exec(text)?.slice(1).find(Boolean) ?? null;
const findYears = text => /\b(\d+)\s*years?/i.exec(text)?.[1] ?? null;
const justNumber = text => /\d+/.exec(text)?.[0] ?? null;

function findShares(text) {
  const named = [...text.matchAll(/(\d+)\s*%?\s*(?:to|for)\s+([a-z]+)/gi)];
  if (named.length < 2) return null;
  const parts = named.map(([, share, name]) => `${share}% to ${/^me$/i.test(name) ? 'me' : capital(name)}`);
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

// Each kind of deal is a form. Every field has a question, a pattern to find it anywhere, and a pattern for a bare answer.
const anything = text => text.trim().replace(/[.!]+$/, '') || null;
const person = { ask: 'Who are you paying?', find: findPerson, answer: text => capital(anything(text) || '') || null };
const amount = { ask: 'How much?', find: findMoney, answer: findMoney };
const FORMS = {
  approval: {
    fields: {
      person,
      amount,
      condition: { ask: 'What has to happen before they get paid?', find: findCondition, answer: anything },
      refund: {
        ask: 'After how many days do you get your money back if it doesn’t happen?',
        find: findRefund,
        answer: justNumber,
      },
    },
    write: s => `I pay ${s.person} ${s.amount} when ${s.condition}. Refund me after ${s.refund} days.`,
  },
  schedule: {
    fields: {
      person,
      amount,
      period: {
        ask: 'How often: every day, week or month?',
        find: findPeriod,
        answer: text => /day|week|month/i.exec(text)?.[0].toLowerCase() ?? null,
      },
      count: { ask: 'How many payments?', find: findCount, answer: justNumber },
    },
    write: s => `I pay ${s.person} ${s.amount} every ${s.period} ${s.count} times.`,
  },
  vesting: {
    fields: { person, amount, years: { ask: 'Over how many years?', find: findYears, answer: justNumber } },
    write: s => `I vest ${s.amount} to ${s.person} over ${s.years} years.`,
  },
  split: {
    fields: {
      shares: { ask: 'Who gets what? For example: 60% to Ana, 40% to Ben.', find: findShares, answer: findShares },
    },
    write: s => `Split every payment ${s.shares}, in USDC.`,
  },
};
const LOST =
  'Sorry, I didn’t get that. I can hold a payment until work is done, pay on a schedule, vest shares, or split sales.';

export function create() {
  let form = null;
  let slots = {};
  let waitingFor = null;

  const next = () => {
    const { fields, write } = FORMS[form];
    waitingFor = Object.keys(fields).find(name => !slots[name]);
    if (waitingFor) return { deal: '', reply: fields[waitingFor].ask };
    const deal = write(slots);
    form = null;
    slots = {};
    return { deal, reply: 'Your contract is ready.' };
  };

  return {
    async say(text) {
      if (form && waitingFor) {
        const value = FORMS[form].fields[waitingFor].answer(text);
        if (!value) return { deal: '', reply: `Sorry, I didn’t get that. ${FORMS[form].fields[waitingFor].ask}` };
        slots[waitingFor] = value;
        return next();
      }
      const { intent, confidence } = classify(text);
      if (intent === 'greeting') return { deal: '', reply: 'Hello! Tell me about the payment you want to set up.' };
      if (intent === 'help' || confidence < 0.6 || !FORMS[intent]) return { deal: '', reply: LOST };
      form = intent;
      slots = {};
      for (const [name, field] of Object.entries(FORMS[form].fields)) slots[name] = field.find(text);
      return next();
    },
  };
}
