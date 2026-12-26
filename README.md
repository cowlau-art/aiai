# aiAI

Describe a deal in plain English. Get a readable Solidity contract, and play the deal through before any money moves. Free, with no sign-up and no fees.

**[Play the demo or write your own deal](https://jameskaholau.com/aiai/)**

The demo has four short levels: get stiffed as a freelancer, split a band's earnings, try to rob the contract, and lose a co-founder. Every payment and refusal in it comes from the same rules engine as the contracts.

```
Pay Ana $500 when the wireframes are approved, then $1,500 when the site is live.
Refund whatever is left after 90 days.
```

aiAI was a startup I co-founded in Berkeley and ran from 2019 to 2023: a no-code way to turn business terms into smart contracts. This repo is a new, open-source version of that idea, written from scratch in December 2026. It contains none of the company's original code.

> **Not audited.** Use a test network, and have the contract reviewed before it holds real money. This isn't legal advice.

## What it writes

| Deal | Example |
|---|---|
| Escrow, up to 20 steps | `Ben pays Ana $2k once Cara signs off on the kitchen. Refund Ben after 6 months.` |
| Scheduled payments | `Pay Ana $2,000 every month for 6 months. I can cancel anytime.` |
| Vesting | `Vest 10,000 USDC to Ana over 4 years with a 1 year cliff.` |
| Splits, up to 20 people | `Split every sale 60% to Ana, 30% to Ben and 10% to Cy.` |

Each one works in ETH or in a 6-decimal dollar token such as USDC.

## How it works

```
sentence ─> parse.js ─> deal (plain JSON) ─┬─> restate.js   the deal in plain English again
                                           ├─> simulate.js  play it through in the browser
                                           └─> solidity.js  one readable contract
```

**It refuses instead of guessing.** The parser is a small grammar, not a language model. Every word must be used by a rule or be harmless filler. "Never pay Ana $500 when it's done" isn't quietly read as "pay Ana". It stops and points at *Never*. The same sentence always gives the same contract.

**It asks about missing terms.** Leave off the refund date and it explains that the money could be stuck forever, then waits for an answer. When it assumes something, like who approves, it says so.

**The read-back comes from the structure**, not from what you typed, so it shows what the contract will do.

## How it's tested

```
npm install
npm test
```

- **Contract against simulator.** Random deals are compiled with `solc` and run on an in-memory Ethereum virtual machine beside the JavaScript simulator. Random people do random things at random times. After every step, both must agree on the result, the reason for any refusal and every balance. The default run covers 120 deals. The longest so far covered 1,500, with up to 25 steps each. Set `GAMES` and `SEED` to run your own.
- **Round trip.** 2,000 random deals are written out in English and parsed back. Each must come back identical.
- **Refusals.** Negations, second payees, exceptions, mixed currencies and time limits hidden in conditions must all be rejected.
- **Hostile cases.** Text that tries to break out of a comment or string, a payee contract that calls back in while being paid, tokens that return nothing and tokens that return false.
- **Do the tests catch bugs?** I planted eight bugs in the generated Solidity, one at a time. The first run caught seven and missed a cliff that was one second off, so there is now a test for that exact second.

## Command line

```
node src/cli.js 'Pay Ana $500 when the design is approved. Refund me after 30 days.' > Escrow.sol
```

Use single quotes, or your shell will eat the `$`.

## As a library

```js
import { build, simulate } from './src/index.js';
const { ok, issues, deal, readback, code } = build('Vest 9 ETH to Ana over 9 days');
```

No runtime dependencies. The dev dependencies are only for the tests.

## Limits

- **One payer, one payee and one approver per deal**, except splits.
- **The approver has the power.** A contract can't tell if a design is good. If the approver never approves, the money goes back on the refund date. There is no dispute process.
- **Money is locked up front**, so a payee can count on it.
- **Fixed calendar.** A month is 30 days, a quarter 90 and a year 365.
- **Block time** can be nudged by a few seconds, which matters only for very short deals.
- **Tokens that take a fee on transfer or change balances on their own aren't supported.** Dollar tokens can also freeze an address, and this can't prevent that.
- **English only**, and a narrow English at that.

## Run the site locally

```
npm start
```

Plain HTML, CSS and JavaScript, with no build step. `game.js` is the demo, `app.js` is the editor and `src/` is the engine.

## License

MIT
