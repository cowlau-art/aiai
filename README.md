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

## Trade energy with AI

**[Say the deal and watch it run](https://aiai.jameskaholau.com/energy/).** You describe a power deal in everyday words. The AI writes the terms, and they become a smart contract between you and a wind or solar farm. Then a year of real California prices runs through it, hour by hour: the grid publishes a price, Chainlink brings it in, the contract checks every rule, and money moves out of the collateral.

It starts simple and gets as complicated as a real one. A price floor and ceiling, negative prices, a liability cap, an output guarantee with liquidated damages, storms, disputes, missing data, early exit and margin calls are each one sentence. The simple deal is about 190 lines of Solidity with 37 decisions in it. With every clause on, it's about 310 lines and 69 decisions. The rules are in [`agreement.js`](energy/agreement.js), which writes the contract and also plays it.

### How the price gets in

A contract can't look anything up, so bad data is the biggest risk in a deal like this.

- [`power-price/`](energy/chainlink/power-price/) is a workflow for the **Chainlink Runtime Environment (CRE)**. Every node downloads the hourly day-ahead price from CAISO by itself, and they have to agree exactly before anything is written.
- [`ChainlinkFeed`](energy/contracts/ChainlinkFeed.sol) is the contract that receives it. It only accepts reports from Chainlink's forwarder and from the right workflow owner, refuses prices outside set limits, and leaves time for corrections before a price becomes final. CAISO can correct a day-ahead price for three business days, and no number of honest nodes can fix a price that was wrong at the source.
- [`PowerIndexFeed`](energy/contracts/PowerIndexFeed.sol) reads prices from [PowerIndex](https://github.com/wollbo/powerindex), Hilding Wollbo's 2026 Chainlink hackathon project, which put Nordic power prices on the Sepolia test network. This adapter is original code. PowerIndex's own code isn't copied here.

**What has and hasn't run.** The workflow passes its tests on real CAISO files and compiles to the WebAssembly that Chainlink runs. It has not run on Chainlink's network yet, which needs an account. The website reads saved prices and shows how the Chainlink step works.

```
cd energy/chainlink/power-price
bun install && bun test
cd .. && cre login && cre workflow simulate power-price
```

### Behind it

A 100 MW data center that buys solar equal to 100% of its yearly use covers only **45%** of its power hour by hour. Half solar and half wind gets to **71%**. That solar earned about $16 per MWh in a year when the average price was $30, because everyone's solar arrives at noon. Those numbers come from 8,760 hours of CAISO data, November 2025 to October 2026.

| Contract | What it does | The interesting part |
|---|---|---|
| [`PowerAuction`](energy/contracts/PowerAuction.sol) | Trades one hour of power at a single price, then pays sellers by meter | It never sorts the orders. Anyone submits a price, and two sums prove it's the only right one. 64 orders clear in about 2 million gas. |
| [`PowerSwap`](energy/contracts/PowerSwap.sol) | A virtual power purchase agreement, settled every hour | Collateral, margin calls, default and negative prices |
| [`HourlyCertificates`](energy/contracts/HourlyCertificates.sol) | Proof of clean power that only counts in the hour it was made | No counting twice, and no claiming more than the meter shows |
| [`FlexContract`](energy/contracts/FlexContract.sol) | Pays a site to use less when the grid is tight | A ten-day baseline on chain, and a demo of how to cheat it |
| [`Feed`](energy/contracts/Feed.sol) | Brings prices and meter readings in from three reporters | One liar can't move it, and a final reading can't change |

**How they're tested.** `energy/model.js` has the same rules in JavaScript. Random histories run through both the model and the compiled contract on an Ethereum virtual machine, and both must agree on every result, refusal and balance. The auction is also checked against brute force on 400 random books: exactly one price passes, and it trades the most power possible. The year model is checked against a separate Python calculation. Then I planted 26 bugs in the Solidity. The first version of the tests caught 19, so I added exact tests for the seven that got through. All 26 are caught now. The AI-written agreement got 23 more. Five slipped through at first, and all 23 are caught now. The Chainlink contracts got 17, and 14 are caught. The other three are calendar changes that make no difference on any date tested, through 2160.

**Known limits.** Two dishonest reporters out of three can set any price. If the reporters never agree, the money waits. Orders are visible before the auction closes. The auction doesn't take offers below zero. The baseline can be gamed. An agreement's judge can be wrong, and a side can only lose the collateral it put in. In the U.S., swaps and wholesale power sales are regulated, so a real one needs lawyers first.

To download the market data again: `python3 energy/fetch_caiso.py 2025-11-01 > energy/caiso.json`

## What it writes

| Deal | Example |
|---|---|
| Escrow, up to 20 steps | `Ben pays Ana $2k once Cara signs off on the kitchen. Refund Ben after 6 months.` |
| The same, with lawyers involved | `… 2 of Cara, Dev and Elena approve. Each payment loses 5% for every week after 60 days, up to 20%. Hold back 10% of each payment for 30 days. Kim settles arguments.` |
| Scheduled payments | `Pay Ana $2,000 every month for 6 months. I can cancel anytime.` |
| Vesting | `Vest 10,000 USDC to Ana over 4 years with a 1 year cliff.` |
| Splits, up to 20 people | `Split every sale 60% to Ana, 30% to Ben and 10% to Cy.` |

Those work in ETH or in a 6-decimal dollar token such as USDC. There are nine more kinds:

| Kind | What it does | Outside facts |
|---|---|---|
| Insurance | Pays when a number crosses a line, such as a flight delay or rainfall | Chainlink report |
| Delivery | Pays on arrival, minus a cut for every hour a sensor was too warm | Chainlink report |
| Priced payment | A dollar amount paid in ETH at the current price | Chainlink price feed |
| Loan | Dollars lent against ETH. The lender can step in if it's late or the ETH falls | Chainlink price feed |
| Swap pool | People trade ETH and dollars with a formula | None. The formula sets the price |
| Tickets | Numbered tickets with a resale cut and a resale limit | None |
| Coin | A fixed-supply ERC-20 with an optional airdrop | None |
| Group fund | One shared pot. Votes count by money put in | None |
| Smart wallet | A daily limit, helpers for big payments, and a way to replace a lost key | None |

A building deal can use people and Chainlink together: a vote approves the work, bad weather moves the deadlines, and a rise in the price of steel is paid from a reserve.

**What's real about Chainlink here.** The loan and the priced payment read Chainlink's standard price feed. The app's "Use the real price now" button reads that same live feed on the Sepolia test network. Reports about flights, weather, deliveries and steel need a Chainlink workflow for each one, and those aren't written yet. In the app, a small model of the network stands in, and you can make its nodes lie.

## How it works

```
chat ─> worker/chat.js (AI) ─> one exact sentence

sentence ─> parse.js ─> deal (plain JSON) ─┬─> restate.js   the deal in plain English again
                                           ├─> simulate.js  play it through in the browser
                                           └─> solidity.js  one readable contract
```

**The AI listens, the checker decides.** A language model (Gemma 4 on Cloudflare Workers AI, with gpt-oss as a backup, both open models) turns everyday words into one sentence in an exact form. That is all it does. It never writes Solidity, and nothing it says becomes a contract unless the parser accepts the sentence. If the AI adds a number you never said, the app tells you to check it. If the AI is unavailable, exact sentences still work.

**The checker refuses instead of guessing.** It's a small grammar, not a language model. Every word must be used by a rule or be harmless filler. "Never pay Ana $500 when it's done" isn't quietly read as "pay Ana". It stops and points at *Never*. The same sentence always gives the same contract.

**It asks about missing terms.** Leave off the refund date and it explains that the money could be stuck forever, then waits for an answer. When it assumes something, like who approves, it says so.

**The read-back comes from the structure**, not from what you typed, so it shows what the contract will do.

**Every deal gets a term sheet.** [`terms.js`](src/terms.js) lists who's in it, each term with its legal name, what fulfills the contract, what breaks it and what happens to the money. Every lever links to the function behind it. A test fails if a contract has a button the term sheet doesn't explain.

**The picture comes from the code.** Press a button in the simulator and [`trace.js`](src/trace.js) reads the generated Solidity and shows every check that ran, in order, on its real line, up to the one that refused.

## How it's tested

```
npm install
npm test
```

- **Contract against simulator.** Random deals are compiled with `solc` and run on an in-memory Ethereum virtual machine beside the JavaScript simulator. Random people do random things at random times. After every step, both must agree on the result, the reason for any refusal and every balance. The default run covers 120 deals. The longest so far covered 1,500, with up to 25 steps each. Set `GAMES` and `SEED` to run your own.
- **Round trip.** 2,000 random deals are written out in English and parsed back. Each must come back identical.
- **Refusals.** Negations, second payees, exceptions, mixed currencies and time limits hidden in conditions must all be rejected.
- **Hostile cases.** Text that tries to break out of a comment or string, a payee contract that calls back in while being paid, tokens that return nothing and tokens that return false.
- **The nine bigger kinds** each play random games against the compiled contract: random people, prices, reports and waits, with every balance compared after each few moves.
- **Do the tests catch bugs?** I planted eight bugs in the generated Solidity, one at a time. The first run caught seven and missed a cliff that was one second off, so there is now a test for that exact second. The votes, penalties, holdbacks and judge got 15 more. Fourteen are caught, two of them only after I added tests, and the last one doesn't change anything the contract does. The nine bigger kinds and the Chainlink clauses got 44. Forty-one are caught, two only after I added tests, and three change nothing.

## What's in here

| Folder | Language | What it is |
|---|---|---|
| `src/` | JavaScript | The checker, the simulator and the generator that writes the Solidity |
| `contracts/` | Solidity | Five contracts it wrote, ready to read. A test fails if they stop matching the generator. |
| `app.js`, `app/` | JavaScript | The page: the deal box, the chat, the term sheet, the game and the code view |
| `chatbots/` | JavaScript | The 2019 to 2023 chatbots, the version switch and the comparison |
| `energy/` | Solidity, JavaScript, Python | The AI-written agreement, seven fixed contracts, the Chainlink workflow, the same rules in JavaScript, the year model and the market data |
| `worker/` | JavaScript | The chatbot endpoint |
| `evals/` | Python | Grades the chatbot on everyday requests, through the same checker the app uses |
| `test/` | JavaScript, Solidity | The tests above, and the misbehaving tokens they use |

## The chatbot, from 2019 to now

aiAI was a startup from 2019 to 2023, and those were the years chatbots went from filling in forms to writing. The switch above the chat box changes which one you're talking to. Every version sends its sentence to the same checker, so you can see what each one gets past it.

| Version | What it runs on | What was new | Right from one message |
| --- | --- | --- | --- |
| [2019](chatbots/2019.js) | A word-counting classifier and hand-written patterns | Guesses which form you need, then asks for each blank | 4 of 22 |
| [2020](chatbots/2020.js) | DistilBERT, 65 million parameters, in your browser | Reads your message and points at the answers | 4 of 22 |
| [2022](chatbots/2022.js) | FLAN-T5 base, 250 million parameters, in your browser | Writes a whole sentence after seeing three examples | 0 of 22 |
| [2023](worker/chat.js) | Mistral 7B Instruct v0.2, on Cloudflare | Follows instructions and holds a conversation | 10 of 22 |
| [Now](worker/chat.js) | Gemma 4 26B, on Cloudflare | Knows every kind of contract, and fixes its own mistakes when the checker objects | 20 of 22 |

Four of the 22 requests should be turned down, and those are the only four the 2019 and 2020 versions got. The 2022 model scores lower than the forms before it because it always writes something.

These are rebuilt in 2026 with the kinds of tools each year had. They aren't the startup's original code. Each model is one that still runs today, so 2020's is a small public model and not GPT-3, which was never released. The 2022 and 2023 models came out in October and December of those years.

For the current version I tested four open models on the same requests: Gemma 4 26B and Qwen 3.8 27B got 20, gpt-oss 120B and Mistral Small 3.1 got 19. Gemma was twice as fast as Qwen and uses far less of the free allowance. Bigger open models exist, but none of them runs free.

## Using your own ChatGPT or Claude

The free chatbot is a small model. For a smarter one, press ChatGPT or Claude under the chat. It opens your own account, free ones included, with the instructions filled in. Paste the finished deal back and the same checker reads it. The site never sees your account, and there's no API key anywhere.

## Grading the chatbot

```
python3 evals/run.py
```

Twenty-two requests written the way people type: "pay my coach 300 a month for half a year and let me cancel". Each finished deal is compared with the right answer, and requests it should turn down, like loans with nothing locked up and deals in euros, count too.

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

- **One payer and one payee per payment deal**, except splits.
- **A price feed can be wrong or stop.** The contracts refuse a price older than three hours. A loan's lender then has to wait, and the borrower can still pay back.
- **Tickets don't follow the ERC-721 standard**, on purpose. They only move through the contract, so the resale rules hold.
- **In a group fund, one member can keep opening votes**, and nobody can leave while a vote is open.
- **The approver has the power.** A contract can't tell if a design is good. If the approver never approves, the money goes back on the refund date. You can name a vote or a judge instead, and then you're trusting them. A judge who doesn't answer in 30 days loses the say, and the deal carries on.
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
