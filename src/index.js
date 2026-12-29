import { parse } from './parse.js';
import { restate } from './restate.js';
import { solidity } from './solidity.js';
export { parse, restate, solidity };
export { simulate, totalOf } from './simulate.js';
export * from './units.js';

// One call for the whole trip: text in, and either a contract or the reasons there isn't one.
export function build(text) {
  const result = parse(text);
  return result.ok ? { ...result, readback: restate(result.deal), code: solidity(result.deal) } : result;
}
// Answer an open question by adding its suggested words to the end of the deal.
export const applyFix = (text, fix) => text.trim().replace(/[.,;]+$/, '') + fix.append + '.';
