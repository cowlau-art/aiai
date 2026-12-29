// Money and time. Amounts are BigInt base units held as strings; durations keep the unit the person used.
export const DECIMALS = { usd: 6, eth: 18 };
export const HOUR = 3600;
export const DAY = 24 * HOUR;
const SECONDS = {
  minute: 60,
  hour: HOUR,
  day: DAY,
  week: 7 * DAY,
  month: 30 * DAY,
  quarter: 90 * DAY,
  year: 365 * DAY,
};
const NUMBER_WORDS = {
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
const COUNT = '\\d+|' + Object.keys(NUMBER_WORDS).join('|');

export const UNIT = '(?:minute|hour|day|week|month|quarter|year)';
export const DUR = `(?:(?:${COUNT})[\\s-]+${UNIT}s?)`;
export const MONEY =
  '(?:\\$\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|million)\\b)?(?:\\s?(?:USDC?|dollars)\\b)?|\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|million))?\\s?(?:USDC?|dollars|ETH|eth|ether)\\b)';

export function parseDuration(text) {
  const [, count, unit] = new RegExp(`(${COUNT})[\\s-]+(${UNIT})s?`, 'i').exec(text);
  const n = /^\d+$/.test(count) ? Number(count) : NUMBER_WORDS[count.toLowerCase()];
  return { n, unit: unit.toLowerCase() };
}
export const seconds = duration => duration.n * SECONDS[duration.unit];
export const sayDuration = ({ n, unit }) => `${n} ${unit}${n === 1 ? '' : 's'}`;

// How many whole periods fit in a span. A year is 12 months or 4 quarters, whatever the day count says.
export function periodsIn(span, every) {
  const MONTHS = { month: 1, quarter: 3, year: 12 };
  const inMonths = MONTHS[span.unit] && MONTHS[every.unit];
  const length = inMonths ? span.n * MONTHS[span.unit] : seconds(span);
  const period = inMonths ? every.n * MONTHS[every.unit] : seconds(every);
  return period > 0 && length % period === 0 ? length / period : null;
}

export function parseMoney(text) {
  const asset = /eth/i.test(text) ? 'eth' : 'usd';
  const [, whole, fraction = '', scale] = /(\d[\d,]*)(?:\.(\d+))?\s?(k\b|million)?/i.exec(text);
  if (/,/.test(whole) && !/^\d{1,3}(,\d{3})+$/.test(whole))
    return { asset, error: `“${text.trim()}” has a comma in an odd place.` };
  const zeros = !scale ? 0 : scale.toLowerCase() === 'k' ? 3 : 6;
  const places = DECIMALS[asset] + zeros;
  if (fraction.length > places)
    return { asset, error: `“${text.trim()}” has more decimal places than the currency allows.` };
  const amount = BigInt(whole.replace(/,/g, '') + fraction) * 10n ** BigInt(places - fraction.length);
  return amount > 0n ? { asset, amount: String(amount) } : { asset, error: 'The amount has to be more than zero.' };
}
export function sayMoney(amount, asset) {
  const decimals = DECIMALS[asset];
  const digits = String(amount).padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals).replace(/\B(?=(\d{3})+$)/g, ',');
  let fraction = digits.slice(-decimals).replace(/0+$/, '');
  if (asset === 'usd' && fraction.length === 1) fraction += '0'; // $2.50, not $2.5
  const number = whole + (fraction ? '.' + fraction : '');
  return asset === 'usd' ? '$' + number : number + ' ETH';
}
