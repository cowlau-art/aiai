// Money and time. Amounts are BigInt base units held as strings; durations keep the unit the person used.
export const DECIMALS = { usd: 6, eth: 18 };
const SECONDS = {
  minute: 60,
  hour: 3600,
  day: 86400,
  week: 604800,
  month: 30 * 86400,
  quarter: 90 * 86400,
  year: 365 * 86400,
};
const WORDS = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  thirty: 30,
  sixty: 60,
  ninety: 90,
};
const NUM = '\\d+|' + Object.keys(WORDS).join('|');

export const UNIT = '(?:minute|hour|day|week|month|quarter|year)';
export const DUR = `(?:(?:${NUM})[\\s-]+${UNIT}s?)`;
export const MONEY =
  '(?:\\$\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|million)\\b)?(?:\\s?(?:USDC?|dollars)\\b)?|\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|million))?\\s?(?:USDC?|dollars|ETH|eth|ether)\\b)';

export function parseDuration(text) {
  const m = new RegExp(`(${NUM})[\\s-]+(${UNIT})s?`, 'i').exec(text);
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : WORDS[m[1].toLowerCase()];
  return { n, unit: m[2].toLowerCase() };
}
export const seconds = d => d.n * SECONDS[d.unit];
export const sayDuration = d => `${d.n} ${d.unit}${d.n === 1 ? '' : 's'}`;

// How many whole periods fit in a span. A year is 12 months or 4 quarters, whatever the day count says.
export function periodsIn(span, every) {
  const M = { month: 1, quarter: 3, year: 12 };
  const [a, b] =
    M[span.unit] && M[every.unit] ? [span.n * M[span.unit], every.n * M[every.unit]] : [seconds(span), seconds(every)];
  return b > 0 && a % b === 0 ? a / b : null;
}

export function parseMoney(text) {
  const asset = /eth/i.test(text) ? 'eth' : 'usd';
  const m = /(\d[\d,]*)(?:\.(\d+))?\s?(k\b|million)?/i.exec(text);
  if (/,/.test(m[1]) && !/^\d{1,3}(,\d{3})+$/.test(m[1]))
    return { asset, error: `“${text.trim()}” has a comma in an odd place.` };
  const zeros = !m[3] ? 0 : m[3].toLowerCase() === 'k' ? 3 : 6;
  const frac = m[2] || '',
    places = DECIMALS[asset] + zeros;
  if (frac.length > places)
    return { asset, error: `“${text.trim()}” has more decimal places than the currency allows.` };
  const amount = BigInt(m[1].replace(/,/g, '') + frac) * 10n ** BigInt(places - frac.length);
  return amount > 0n ? { asset, amount: String(amount) } : { asset, error: 'The amount has to be more than zero.' };
}
export function sayMoney(amount, asset) {
  const d = DECIMALS[asset],
    s = String(amount).padStart(d + 1, '0');
  let whole = s.slice(0, -d).replace(/\B(?=(\d{3})+$)/g, ','),
    frac = s.slice(-d).replace(/0+$/, '');
  if (asset === 'usd' && frac.length === 1) frac += '0';
  const n = whole + (frac ? '.' + frac : '');
  return asset === 'usd' ? '$' + n : n + ' ETH';
}
