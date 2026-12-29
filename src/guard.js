// Catches numbers the AI wrote that the person never said. They aren't blocked, since "half of $1,000" is fair,
// but the person gets told to check them.
const WORDS = {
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
  const out = new Set();
  for (const m of String(text)
    .toLowerCase()
    .matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(k\b|million\b|m\b)?|\b([a-z]+)\b/g)) {
    if (m[1]) out.add(Number(m[1].replace(/,/g, '')) * (!m[2] ? 1 : m[2] === 'k' ? 1e3 : 1e6));
    else if (WORDS[m[3]]) out.add(WORDS[m[3]]);
  }
  return out;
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
export const invented = (deal, said) => {
  const s = numbers(said),
    t = said.toLowerCase();
  for (const [re, ns] of FAIR) if (re.test(t)) ns.forEach(n => s.add(n));
  for (const n of [...s]) {
    if (/hour|hr/.test(t)) s.add(n * 60);
    if (/half|halves|50\/50|split/.test(t)) s.add(n / 2);
    if (/year/.test(t)) s.add(n * 12);
  }
  return [...numbers(deal)].filter(n => n !== 1 && !s.has(n));
};
// Catches people the AI put in or left out: a deal between two other people mustn't quietly become one with "you" in it.
export const swapped = (deal, said) =>
  /\b(?:me|I|You)\b/.test(deal) &&
  !/\b(?:i|me|my|mine|we|us|our|im|i['’]m|i['’]ll|i['’]ve|myself|you|your)\b/i.test(said);
// People in the deal who never came up. The AI sometimes borrows a name from its examples.
const ROLE = new Set([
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
  ]),
  START =
    /^(?:Pay|Refund|Hold|Each|And|Then|If|Split|Make|Cover|Bigger|They|Nobody|Anyone|My|A|I|You|The|Vest|Chainlink|ETH|USDC|Send|Give|It|Release)$/;
export function strangers(deal, said) {
  const s = said.toLowerCase(),
    out = new Set(),
    text = deal.replace(/called [^.]*? (?=for|with)/g, '').replace(/symbol [A-Z]+/g, '');
  for (const m of text.matchAll(
    /\b([A-Z][a-z]+)\b(?=(?:’s|'s)? (?:pays?|approves?|can|gets?|covers?|sells?|borrows?|leaves?|opens?|settles?|and|when|for|after|\$|\d)|,)/g,
  ))
    if (!START.test(m[1]) && !s.includes(m[1].toLowerCase())) out.add(m[1]);
  for (const m of text.matchAll(
    /\b[Tt]he ([a-z]+) (?:pays?|approves?|gets?|covers?|sells?|borrows?|leaves?|settles?)\b/g,
  ))
    if (!ROLE.has(m[1]) && !s.includes(m[1])) out.add('the ' + m[1]);
  return [...out];
}
