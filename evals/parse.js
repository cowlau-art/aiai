// Reads a sentence on stdin and prints what the checker makes of it, so the Python runner grades the real thing.
import { parse } from '../src/index.js';
let s = '';
for await (const c of process.stdin) s += c;
const { deal, ok, issues } = parse(s);
console.log(
  JSON.stringify({
    deal,
    ok,
    errors: issues.filter(i => i.level === 'error').map(i => i.text),
    asks: issues.filter(i => i.level === 'question').map(i => i.text),
  }),
);
