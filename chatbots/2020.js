// 2020: a language model that can read, but not write.
//
// DistilBERT, released in late 2019, is trained to answer a question by pointing at words in a text. So the bot asks it
// "Who gets paid?" about what you typed, instead of matching patterns. It copes with names and word order that the 2019
// patterns miss. It still can't write a sentence of its own, so the four forms and the intent classifier stay.
//
// Runs the real model in your browser. Written in 2026 to show the technique. It is not the startup's original code.
import { classify, findMoney } from './2019.js';
import { loadModel } from './library.js';

export const MODEL = 'Xenova/distilbert-base-cased-distilled-squad';
export const MEGABYTES = 66;
const SURE = 0.3; // below this, ask the person instead

const capital = text => text[0].toUpperCase() + text.slice(1);
const cleanName = text => {
  const name = text
    .replace(/^(?:my|the|a|his|her)\s+/i, 'the ')
    .replace(/[^a-z ]/gi, '')
    .trim();
  if (/^(?:i|me|im)$/i.test(name)) return 'me';
  if (!name.startsWith('the ')) return capital(name.split(' ')[0].toLowerCase());
  const parts = name.split(' ');
  return parts.length > 2 ? capital(parts.at(-1)) : name.toLowerCase(); // "his lawyer sara" is Sara
};
const number = text => /\d+/.exec(text)?.[0] ?? null;
const FIELDS = {
  payer: { about: 'Who is paying the money?', ask: 'Who is paying?', clean: cleanName },
  payee: { about: 'Who gets paid?', ask: 'Who gets paid?', clean: cleanName },
  amount: { about: 'How much money is paid?', ask: 'How much?', clean: findMoney },
  condition: {
    about: 'What has to happen before the money is paid?',
    ask: 'What has to happen first?',
    clean: text => text.replace(/^(?:when|once|if)\s+/i, ''),
  },
  refund: {
    about: 'After how many days is the money refunded?',
    ask: 'After how many days is it refunded?',
    clean: number,
  },
  period: {
    about: 'How often is it paid?',
    ask: 'How often: every day, week or month?',
    clean: text => /day|week|month/i.exec(text)?.[0].toLowerCase() ?? null,
  },
  count: { about: 'How many payments are there?', ask: 'How many payments?', clean: number },
  years: { about: 'Over how many years?', ask: 'Over how many years?', clean: number },
};
const pays = who => (who === 'me' ? 'I pay' : `${capital(who)} pays`);
const FORMS = {
  approval: {
    needs: ['payer', 'payee', 'amount', 'condition', 'refund'],
    write: s =>
      `${pays(s.payer)} ${s.payee} ${s.amount} when ${s.condition}. Refund ${s.payer} after ${s.refund} days.`,
  },
  schedule: {
    needs: ['payer', 'payee', 'amount', 'period', 'count'],
    write: s => `${pays(s.payer)} ${s.payee} ${s.amount} every ${s.period} ${s.count} times.`,
  },
  vesting: {
    needs: ['payee', 'amount', 'years'],
    write: s => `I vest ${s.amount} to ${s.payee} over ${s.years} years.`,
  },
};

export function create({ onProgress } = {}) {
  let form = null;
  let slots = {};
  let waitingFor = null;

  const next = () => {
    waitingFor = FORMS[form].needs.find(name => !slots[name]);
    if (waitingFor) return { deal: '', reply: FIELDS[waitingFor].ask };
    const deal = FORMS[form].write(slots);
    form = null;
    return { deal, reply: 'Your contract is ready.' };
  };

  return {
    async say(text) {
      if (form && waitingFor) {
        slots[waitingFor] = FIELDS[waitingFor].clean(text);
        return next();
      }
      const { intent, confidence } = classify(text);
      if (!FORMS[intent] || confidence < 0.6)
        return { deal: '', reply: 'I can only hold a payment until work is done, pay on a schedule, or vest shares.' };
      const read = await loadModel('question-answering', MODEL, onProgress);
      form = intent;
      slots = {};
      for (const name of FORMS[form].needs) {
        const { answer, score } = await read(FIELDS[name].about, text);
        slots[name] = score >= SURE ? FIELDS[name].clean(answer) : null;
      }
      if (slots.payee === slots.payer) slots.payee = null; // nobody pays themselves
      return next();
    },
  };
}
