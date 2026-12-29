// How sentences are read and written: the patterns for names and amounts, and the words that go around them.
import { DUR, MONEY, parseMoney, sayMoney } from './units.js';
export { DUR, MONEY };

// Someone in a deal: "the landlord", "my coach", "me", or one or two capitalized words that aren't the start of a clause.
export const PARTY =
  '(?:[Tt]he [a-z]+|[Mm]y [a-z]+|me|I|(?!(?:Pay|Refund|Hold|Each|And|Then|Or|If|When)\\b)[A-Z][\\w’-]*(?: [A-Z][\\w’-]*)?)';
export const NAME = `(?:${PARTY}|[Yy]ou)`;
export const LIST = `${NAME}(?:, ${NAME})*,? and ${NAME}`;
export const PCT = '(\\d+(?:\\.\\d{1,2})?)\\s?%';
export const NUM = '(-?\\d[\\d,]*(?:\\.\\d{1,2})?)';
export const INT = '(\\d[\\d,]*)';
export const TITLE = '([A-Z0-9][A-Za-z0-9 ’]{0,30})';

// ---- from the sentence to the deal
export const person = text => (/^(?:me|I|you|You)$/.test(text) ? 'You' : text.replace(/^(?:my|the|My|The) /, 'the '));
export const personList = text => text.split(/,? and |, /).map(person);
export const sameName = (...names) => new Set(names.map(name => name.toLowerCase())).size < names.length;
export const parseInteger = text => Number(text.replace(/,/g, ''));
// Percentages are kept in hundredths of a percent, so 2.5% is 250. Numbers in reports are kept in hundredths too.
export const parsePercent = text => Math.round(Number(text) * 100);
export const parseHundredths = text => String(Math.round(Number(text.replace(/,/g, '')) * 100));

function parseAmount(text, asset, name) {
  const money = parseMoney(text);
  if (money.error) throw Error(money.error);
  if (money.asset !== asset) throw Error(`“${text}” has to be in ${name} here.`);
  return money.amount;
}
export const parseDollars = text => parseAmount(text, 'usd', 'dollars');
export const parseEther = text => parseAmount(text, 'eth', 'ETH');

// ---- from the deal back to words
export const capitalize = text => text[0].toUpperCase() + text.slice(1);
export const lowerYou = name => (name === 'You' ? 'you' : name);
export const verb = (who, word) => (who === 'You' ? word : word + 's');
export const does = (who, word) => `${capitalize(who)} ${verb(who, word)}`; // "Ben pays", "You pay"
export const joinNames = names =>
  names.length < 2 ? names.join('') : names.slice(0, -1).map(lowerYou).join(', ') + ' and ' + lowerYou(names.at(-1));
export const sayPercent = hundredths => hundredths / 100 + '%';
export const sayHundredths = hundredths => (Number(hundredths) / 100).toLocaleString('en-US');
export const sayWhole = number => Number(number).toLocaleString('en-US');
export const sayDollars = amount => sayMoney(amount, 'usd');
export const sayEther = amount => sayMoney(amount, 'eth');
// The two above are exact. These round, for sums the simulator works out.
export const about = wei => {
  const ether = Number(wei) / 1e18;
  return (ether < 1 ? ether.toPrecision(4) : ether.toFixed(4)).replace(/\.?0+$/, '') + ' ETH';
};
export const cents2 = amount =>
  '$' +
  (Number(amount) / 1e6).toLocaleString('en-US', {
    minimumFractionDigits: Number(amount) % 1e6 ? 2 : 0,
    maximumFractionDigits: 2,
  });
