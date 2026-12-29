// Catches numbers the AI wrote that the person never said. They aren't blocked, since "half of $1,000" is fair,
// but the person gets told to check them.
const NUMBER_WORDS = {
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
  eleven: 11,
  twelve: 12,
  thirty: 30,
  sixty: 60,
  ninety: 90,
  hundred: 100,
  thousand: 1000,
};
export function numbers(text) {
  const found = new Set();
  const pattern = /(\d[\d,]*(?:\.\d+)?)\s?(k\b|million\b|m\b)?|\b([a-z]+)\b/g;
  for (const [, digits, scale, word] of String(text).toLowerCase().matchAll(pattern)) {
    if (digits) found.add(Number(digits.replace(/,/g, '')) * (!scale ? 1 : scale === 'k' ? 1e3 : 1e6));
    else if (NUMBER_WORDS[word]) found.add(NUMBER_WORDS[word]);
  }
  return found;
}
// Fair to work out from what they said: hours into minutes, half of a total, a week as 7 days, half a year as 6 payments.
const FAIR = [
  [/half (?:a|the) year/, [6, 180]],
  [/half/, [50]],
  [/\bweek/, [7]],
  [/\bmonth/, [30]],
  [/\byear/, [12, 365]],
  [/\bfortnight/, [14]],
  [/couple/, [2]],
  [/dozen/, [12]],
  [/quarter/, [3, 25, 90]],
  [/third/, [33.33, 33.34]],
];
export function invented(deal, said) {
  const words = said.toLowerCase();
  const fair = numbers(said);
  for (const [pattern, meanings] of FAIR) if (pattern.test(words)) meanings.forEach(n => fair.add(n));
  for (const n of [...fair]) {
    if (/hour|hr/.test(words)) fair.add(n * 60);
    if (/half|halves|50\/50|split/.test(words)) fair.add(n / 2);
    if (/year/.test(words)) fair.add(n * 12);
  }
  return [...numbers(deal)].filter(n => n !== 1 && !fair.has(n));
}

// Catches people the AI put in or left out: a deal between two other people mustn't quietly become one with "you" in it.
export const swapped = (deal, said) =>
  /\b(?:me|I|You)\b/.test(deal) &&
  !/\b(?:i|me|my|mine|we|us|our|im|i['’]m|i['’]ll|i['’]ve|myself|you|your)\b/i.test(said);

// Words that look like a person where they stand in the sentence, but aren't one.
const NOT_ROLES = new Set([
  'insurer',
  'flight',
  'rain',
  'wind',
  'eth',
  'deadlines',
  'extra',
  'rest',
  'coins',
  'money',
  'delivery',
  'vote',
  'refund',
]);
const NOT_NAMES =
  /^(?:Pay|Refund|Hold|Each|And|Then|If|Split|Make|Cover|Bigger|They|Nobody|Anyone|My|A|I|You|The|Vest|Chainlink|ETH|USDC|Send|Give|It|Release)$/;

// People in the deal who never came up. The AI sometimes borrows a name from its examples.
export function strangers(deal, said) {
  const heard = said.toLowerCase();
  const text = deal.replace(/called [^.]*? (?=for|with)/g, '').replace(/symbol [A-Z]+/g, ''); // titles aren't people
  const names = text.matchAll(
    /\b([A-Z][a-z]+)\b(?=(?:’s|'s)? (?:pays?|approves?|can|gets?|covers?|sells?|borrows?|leaves?|opens?|settles?|and|when|for|after|\$|\d)|,)/g,
  );
  const roles = text.matchAll(
    /\b[Tt]he ([a-z]+) (?:pays?|approves?|gets?|covers?|sells?|borrows?|leaves?|settles?)\b/g,
  );
  const unknown = new Set();
  for (const [, name] of names) if (!NOT_NAMES.test(name) && !heard.includes(name.toLowerCase())) unknown.add(name);
  for (const [, role] of roles) if (!NOT_ROLES.has(role) && !heard.includes(role)) unknown.add('the ' + role);
  return [...unknown];
}
