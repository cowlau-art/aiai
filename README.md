# aiAI

An AI chatbot that writes smart contracts. Tell it your deal in everyday words, get a readable Solidity contract, and play it through before any money moves. Free, with no sign-up and no fees.

**[Chat with it or play the demo](https://aiai.jameskaholau.com/)**

The demo has four short levels: get stiffed as a freelancer, split a band's earnings, try to rob the contract, and lose a co-founder. Every payment and refusal in it comes from the same rules engine as the contracts.

```
Pay Ana $500 when the wireframes are approved, then $1,500 when the site is live.
Refund whatever is left after 90 days.
```

aiAI was a startup I co-founded in Berkeley and ran from 2019 to 2023: an AI chatbot that wrote smart contracts and their code from a text prompt, for people who don't code. This repo is a new, open-source version of that idea, written from scratch in December 2026. It contains none of the company's original code.

> **Not audited.** Use a test network, and have the contract reviewed before it holds real money. This isn't legal advice.

## The energy desk

**[Power a data center for a year](https://aiai.jameskaholau.com/energy/)** on real California prices, and play the contracts that settle it.

A 100 MW data center that buys solar equal to 100% of its yearly use covers only **45%** of its power hour by hour. Half solar and half wind gets to **71%**. That solar earned about $16 per MWh in a year when the average price was $30, because everyone's solar arrives at noon. Those numbers come from 8,760 hours of CAISO data, November 2025 to October 2026.

| Contract | What it does | The interesting part |
|---|---|---|
| [`PowerAuction`](energy/contracts/PowerAuction.sol) | Trades one hour of power at a single price, then pays sellers by meter | It never sorts the orders. Anyone submits a price, and two sums prove it's the only right one. 64 orders clear in about 2 million gas. |
| [`PowerSwap`](energy/contracts/PowerSwap.sol) | A virtual power purchase agreement, settled every hour | Collateral, margin calls, default and negative prices |
| [`HourlyCertificates`](energy/contracts/HourlyCertificates.sol) | Proof of clean power that only counts in the hour it was made | No counting twice, and no claiming more than the meter shows |
| [`FlexContract`](energy/contracts/FlexContract.sol) | Pays a site to use less when the grid is tight | A ten-day baseline on chain, and a demo of how to cheat it |
| [`Feed`](energy/contracts/Feed.sol) | Brings prices and meter readings in from three reporters | One liar can't move it, and a final reading can't change |

**How they're tested.** `energy/model.js` has the same rules in JavaScript. Random histories run through both the model and the compiled contract on an Ethereum virtual machine, and both must agree on every result, refusal and balance. The auction is also checked against brute force on 400 random books: exactly one price passes, and it trades the most power possible. The year model is checked against a separate Python calculation. Then I planted 26 bugs in the Solidity. The first version of the tests caught 19, so I added exact tests for the seven that got through. All 26 are caught now.

**Known limits.** Two dishonest reporters out of three can set any price. If the reporters never agree, the money waits. Orders are visible before the auction closes. The auction doesn't take offers below zero. The baseline can be gamed. In the U.S., swaps and wholesale power sales are regulated, so a real one needs lawyers first.

To download the market data again: `python3 energy/fetch_caiso.py 2025-11-01 > energy/caiso.json`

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
chat ─> worker/chat.js (AI) ─> one exact sentence

sentence ─> parse.js ─> deal (plain JSON) ─┬─> restate.js   the deal in plain English again
                                           ├─> simulate.js  play it through in the browser
                                           └─> solidity.js  one readable contract
```

**The AI listens, the checker decides.** A language model (Gemma on Cloudflare Workers AI, with Llama as a backup) turns everyday words into one sentence in an exact form. That is all it does. It never writes Solidity, and nothing it says becomes a contract unless the parser accepts the sentence. If the AI adds a number you never said, the app tells you to check it. If the AI is unavailable, exact sentences still work.

**The checker refuses instead of guessing.** It's a small grammar, not a language model. Every word must be used by a rule or be harmless filler. "Never pay Ana $500 when it's done" isn't quietly read as "pay Ana". It stops and points at *Never*. The same sentence always gives the same contract.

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

## What's in here

| Folder | Language | What it is |
|---|---|---|
| `src/` | JavaScript | The checker, the simulator and the generator that writes the Solidity |
| `contracts/` | Solidity | Five contracts it wrote, ready to read. A test fails if they stop matching the generator. |
| `energy/` | Solidity, JavaScript, Python | The energy desk: five contracts, the same rules in JavaScript, the year model and the market data |
| `worker/` | JavaScript | The chatbot endpoint |
| `evals/` | Python | Grades the chatbot on everyday requests, through the same checker the app uses |
| `test/` | JavaScript, Solidity | The tests above, and the misbehaving tokens they use |

## Grading the chatbot

```
python3 evals/run.py
```

Fourteen requests written the way people type: "pay my coach 300 a month for half a year and let me cancel". Each finished deal is compared with the right answer, and requests it should turn down, like loans and meme coins, count too.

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

Plain HTML, CSS and JavaScript, with no build step. `wrangler.jsonc` deploys it to Cloudflare Workers. The chatbot needs `worker/chat.js` served at `/api/aiai` on Cloudflare Workers with an `AI` binding. Without it, the page still accepts exact sentences.

## License

MIT
