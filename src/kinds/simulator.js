// What the simulators in this folder share: a clock, the money the contract holds, and who is owed what.
import { about, capitalize, cents2 } from '../shared.js';
import { DAY, HOUR, sayDuration, seconds } from '../units.js';

export const refuse = why => ({ ok: false, why });
// `branches` in the extras says which way each "if" in the Solidity went. src/trace.js reads it.
export const accept = (say, extras = {}) => ({ ok: true, say, ...extras });

const PRICE_AGE = 3 * HOUR; // the contract refuses an older price

// Dollars have 6 decimals, Chainlink's price 8 and ETH 18, so converting between them takes 20.
const PRICE_SCALE = 10n ** 20n;
export const etherFor = (dollars, price) => (dollars * PRICE_SCALE) / price;
export const dollarsFor = (ether, price) => (ether * price) / PRICE_SCALE;

export const smaller = (a, b) => (a < b ? a : b);

// The buttons that move time forward.
export const HOUR_JUMP = ['1 hour', HOUR];
export const DAY_JUMP = ['1 day', DAY];
export const jumpBy = duration => [sayDuration(duration), seconds(duration)];

export function books(people) {
  const state = {
    now: 0,
    usd: 0n,
    eth: 0n,
    owed: {},
    owedEth: {},
    net: {}, // what each person is up or down, in dollars
    netEth: {},
    price: null,
    priceAt: 0,
  };
  const add = (balances, who, amount) => {
    balances[who] = (balances[who] || 0n) + amount;
  };
  const functions = {}; // the contract's functions, by their Solidity names
  const sim = {
    S: state,
    functions,
    people,
    take(who, amount) {
      state.usd += amount;
      add(state.net, who, -amount);
    },
    takeEth(who, amount) {
      state.eth += amount;
      add(state.netEth, who, -amount);
    },
    pay(who, amount) {
      state.usd -= amount;
      add(state.net, who, amount);
    },
    payEth(who, amount) {
      state.eth -= amount;
      add(state.netEth, who, amount);
    },
    owe(who, amount) {
      if (amount) add(state.owed, who, amount);
    },
    oweEth(who, amount) {
      if (amount) add(state.owedEth, who, amount);
    },
    priceProblem() {
      if (state.price === null || state.price <= 0n) return 'no price';
      return state.now >= state.priceAt + PRICE_AGE ? 'old price' : null;
    },
    wait(secs) {
      state.now += secs;
    },
    feed(price) {
      state.price = price;
      state.priceAt = state.now;
    },
    // Plays one move: { who, fn, args, value }, where value is the ETH sent along.
    go({ who, fn, args = [], value }) {
      return functions[fn](who, ...args, ...(value === undefined ? [] : [value]));
    },
    withdrawMove: who => ({ who, label: 'Take my money out', fn: 'withdraw' }),
  };
  functions.withdraw = who => {
    const dollars = state.owed[who] || 0n;
    const ether = state.owedEth[who] || 0n;
    if (dollars + ether === 0n) return refuse('nothing due');
    state.owed[who] = 0n;
    state.owedEth[who] = 0n;
    if (dollars) sim.pay(who, dollars);
    if (ether) sim.payEth(who, ether);
    const taken = [dollars && cents2(dollars), ether && about(ether)].filter(Boolean).join(' and ');
    return accept(`${capitalize(who)} took out ${taken}.`, {
      branches: { 'dollars > 0': dollars > 0n, 'coins > 0': ether > 0n },
    });
  };
  return sim;
}
