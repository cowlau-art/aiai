// Catches numbers the AI wrote that the person never said. They aren't blocked, since "half of $1,000" is fair,
// but the person gets told to check them.
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirty: 30, sixty: 60, ninety: 90, hundred: 100, thousand: 1000 };
export function numbers(text) {
  const out = new Set();
  for (const m of String(text).toLowerCase().matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(k\b|million\b|m\b)?|\b([a-z]+)\b/g)) {
    if (m[1]) out.add(Number(m[1].replace(/,/g, '')) * (!m[2] ? 1 : m[2] === 'k' ? 1e3 : 1e6)); else if (WORDS[m[3]]) out.add(WORDS[m[3]]);
  }
  return out;
}
export const invented = (deal, said) => { const s = numbers(said); return [...numbers(deal)].filter(n => n !== 1 && !s.has(n)); };
// Catches people the AI put in or left out: a deal between two other people mustn't quietly become one with "you" in it.
export const swapped = (deal, said) => /\b(?:me|I|You)\b/.test(deal) && !/\b(?:i|me|my|mine|we|us|our|im|i['’]m|i['’]ll|i['’]ve|myself|you|your)\b/i.test(said);
