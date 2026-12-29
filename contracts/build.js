// Writes the example contracts in this folder. Run "npm run examples" after changing src/solidity.js.
// test/examples.test.js fails if a committed file no longer matches what the generator produces.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from '../src/index.js';
export const EXAMPLES = {
  'FreelanceEscrow.sol':
    'Ben pays Ana $500 when the wireframes are approved, then $1,500 when the site is live. Cara approves. Refund Ben after 90 days.',
  'CarSaleEscrow.sol':
    'The buyer pays the seller 2 ETH when the title is transferred. The agent approves. Refund the buyer after 45 days.',
  'MonthlyRetainer.sol': 'I pay Ana $2,000 every month 6 times. I can cancel.',
  'FounderVesting.sol': 'I vest $48,000 to Dev over 4 years with a 1 year cliff. I can cancel.',
  'BandSplit.sol': 'Split every payment 50% to Ana, 30% to Ben and 20% to Cara, in ETH.',
};
export const render = text => build(text).code;
if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const [f, t] of Object.entries(EXAMPLES)) writeFileSync(new URL(f, import.meta.url), render(t));
