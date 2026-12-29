// The same rules as the contracts in energy/contracts, in JavaScript, so they can be played in a browser.
// test/energy.test.js runs random histories through both and compares every step.
// Money, prices and energy are BigInt, in the units described in contracts/Base.sol. Hours are plain numbers.
import { quorum } from '../src/oracle.js';
import { DAY, HOUR } from '../src/units.js';
export { DAY, HOUR };

const refuse = why => ({ ok: false, why });
const accept = (extra = {}) => ({ ok: true, ...extra });
const smaller = (a, b) => (a < b ? a : b);
const ascending = (a, b) => (a < b ? -1 : 1);

// `t` is the time in seconds, and whoever is playing moves it.
export function clock(hour = 0) {
  return {
    t: hour * HOUR,
    get hour() {
      return Math.floor(this.t / HOUR);
    },
  };
}

// Feed.sol. Three reporters, and the middle answer wins.
export function feed(clock) {
  const readings = new Map();
  const keyOf = (series, hour) => series + ':' + hour;
  return {
    readings,
    report(reporter, series, hour, value) {
      if (![0, 1, 2].includes(reporter)) return refuse('only reporters');
      if (clock.hour <= hour) return refuse('hour not over');
      const key = keyOf(series, hour);
      const values = readings.get(key) || [null, null, null];
      if (values[reporter] !== null) return refuse('already reported');
      values[reporter] = BigInt(value);
      readings.set(key, values);
      return accept();
    },
    read(series, hour) {
      const values = readings.get(keyOf(series, hour)) || [];
      const reported = values.filter(value => value !== null);
      const matching = reported.find((value, i) => reported.indexOf(value) !== i);
      if (matching !== undefined) return accept({ value: matching });
      if (reported.length < 3) return refuse('not final');
      return accept({ value: reported.sort(ascending)[1] });
    },
  };
}

// The four sums the contract uses to judge a price.
export function sums(orders, price) {
  const mwh = matches => orders.filter(matches).reduce((sum, order) => sum + order.mwh, 0n);
  return {
    above: mwh(order => order.buy && order.limit > price),
    demand: mwh(order => order.buy && order.limit >= price),
    below: mwh(order => !order.buy && order.limit < price),
    supply: mwh(order => !order.buy && order.limit <= price),
  };
}
// Finds the one price the contract will accept. Only an order's own limit, or zero, can be it.
export function findPrice(orders) {
  const candidates = [0n, ...new Set(orders.map(order => order.limit))].sort(ascending);
  return candidates.find(price => {
    const { above, demand, below, supply } = sums(orders, price);
    return above <= supply && (demand > below || price === 0n);
  });
}

// PowerAuction.sol, for one hour of power. `bond` is what a seller puts down for each MWh.
export function auction(clock, feed, hour, bond) {
  const MAX_ORDERS = 64;
  const state = { orders: [], credit: {}, cleared: false, settled: false, price: 0n, volume: 0n, cash: 0n };
  const addCredit = (who, amount) => {
    state.credit[who] = (state.credit[who] || 0n) + amount;
  };
  return {
    state,
    order(who, buy, limit, mwh) {
      if (clock.hour >= hour) return refuse('closed');
      if (state.cleared) return refuse('already cleared');
      if (state.orders.some(order => order.who === who)) return refuse('one order each');
      if (state.orders.length >= MAX_ORDERS) return refuse('full');
      if (!(mwh > 0n && mwh <= 10n ** 6n && limit <= 10n ** 12n)) return refuse('bad order');
      state.orders.push({ who, buy, limit, mwh, filled: 0n });
      state.cash += (buy ? limit : bond) * mwh;
      return accept();
    },
    clear(price) {
      if (clock.hour < hour) return refuse('still open');
      if (state.cleared) return refuse('already cleared');
      const { above, demand, below, supply } = sums(state.orders, price);
      if (above > supply) return refuse('price too low');
      if (!(demand > below || price === 0n)) return refuse('price too high');
      state.cleared = true;
      state.price = price;
      state.volume = smaller(demand, supply);
      // Better orders fill first. Orders exactly at the price share what's left, earliest first.
      let buyLeft = state.volume - above;
      let sellLeft = state.volume - below;
      for (const order of state.orders) {
        const { who, buy, limit, mwh } = order;
        if (buy ? limit > price : limit < price) {
          order.filled = mwh;
        } else if (limit === price) {
          order.filled = smaller(mwh, buy ? buyLeft : sellLeft);
          if (buy) buyLeft -= order.filled;
          else sellLeft -= order.filled;
        }
        addCredit(who, buy ? limit * mwh - price * order.filled : bond * (mwh - order.filled));
      }
      return accept({ volume: state.volume });
    },
    settle() {
      if (!state.cleared) return refuse('not cleared');
      if (state.settled) return refuse('already settled');
      const perMwh = state.price + bond;
      const sellers = state.orders.filter(order => !order.buy && order.filled > 0n);
      const readings = sellers.map(({ who }) => feed.read(who, hour));
      const missing = readings.find(reading => !reading.ok);
      if (missing) return missing;

      // A seller is paid for what it delivered. What it loses on the rest goes into the pot.
      let pot = 0n;
      sellers.forEach((order, i) => {
        const made = readings[i].value;
        order.delivered = made <= 0n ? 0n : smaller(made, order.filled * 1000n); // kWh
        const earned = (perMwh * order.delivered) / 1000n;
        addCredit(order.who, earned);
        pot += perMwh * order.filled - earned;
      });
      state.settled = true;
      state.pot = pot;
      // The buyers share the pot. Differences of running totals add up to it exactly.
      let seen = 0n;
      for (const { who, buy, filled } of state.orders) {
        if (!buy || filled === 0n) continue;
        addCredit(who, (pot * (seen + filled)) / state.volume - (pot * seen) / state.volume);
        seen += filled;
      }
      return accept({ pot });
    },
    withdraw(who) {
      const amount = state.credit[who] || 0n;
      if (amount === 0n) return refuse('nothing due');
      state.credit[who] = 0n;
      state.cash -= amount;
      return accept({ amount });
    },
  };
}

// PowerSwap.sol. Side 0 is the buyer, 1 is the farm.
// terms: { strike, firstHour, hourCount, margin, minimum, cure, skipNegative, priceSeries, meterSeries }
export function swap(clock, feed, terms) {
  const state = {
    status: 'Waiting',
    nextHour: terms.firstHour,
    held: [0n, 0n],
    calledAt: [0, 0],
    shortfall: 0n,
    cash: 0n,
  };
  const isSide = me => me === 0 || me === 1;
  const checkMargin = side => {
    if (state.held[side] >= terms.minimum) state.calledAt[side] = 0;
    else if (!state.calledAt[side]) state.calledAt[side] = clock.t;
  };
  return {
    state,
    terms,
    join(me) {
      if (!isSide(me)) return refuse('only the two sides');
      if (state.status !== 'Waiting') return refuse('already started');
      if (state.held[me] !== 0n) return refuse('already joined');
      if (clock.hour >= terms.firstHour) return refuse('too late');
      state.held[me] = terms.margin;
      state.cash += terms.margin;
      if (state.held[1 - me] > 0n) state.status = 'Live';
      return accept();
    },
    settle() {
      if (state.status !== 'Live') return refuse('not live');
      const hour = state.nextHour;
      const price = feed.read(terms.priceSeries, hour);
      if (!price.ok) return price;
      const meter = feed.read(terms.meterSeries, hour);
      if (!meter.ok) return meter;
      const kwh = meter.value > 0n ? meter.value : 0n;
      state.nextHour++;

      const isSkipped = price.value < 0n && terms.skipNegative;
      const toBuyer = isSkipped ? 0n : ((price.value - terms.strike) * kwh) / 1000n;
      const loser = toBuyer > 0n ? 1 : 0;
      const owed = toBuyer > 0n ? toBuyer : -toBuyer;
      const paid = smaller(owed, state.held[loser]);
      state.held[loser] -= paid;
      state.held[1 - loser] += paid;
      if (paid < owed) {
        state.shortfall = owed - paid;
        state.status = 'Defaulted';
      } else if (state.nextHour === terms.firstHour + terms.hourCount) {
        state.status = 'Done';
      } else {
        checkMargin(0);
        checkMargin(1);
      }
      return accept({ hour, price: price.value, kwh, toBuyer });
    },
    topUp(me, amount) {
      if (!isSide(me)) return refuse('only the two sides');
      if (state.status !== 'Live') return refuse('not live');
      if (amount <= 0n) return refuse('nothing sent');
      state.held[me] += amount;
      state.cash += amount;
      checkMargin(me);
      return accept();
    },
    terminate(me) {
      if (!isSide(me)) return refuse('only the two sides');
      const them = 1 - me;
      if (state.status !== 'Live') return refuse('not live');
      if (!state.calledAt[them]) return refuse('no margin call');
      if (clock.t < state.calledAt[them] + terms.cure) return refuse('too early');
      const fee = smaller(state.held[them], terms.minimum);
      state.held[them] -= fee;
      state.held[me] += fee;
      state.status = 'Defaulted';
      return accept({ fee });
    },
    withdraw(me) {
      if (!isSide(me)) return refuse('only the two sides');
      const keep = state.status === 'Live' ? terms.margin : 0n;
      if (state.status === 'Waiting' && clock.hour < terms.firstHour) return refuse('not yet');
      if (state.held[me] <= keep) return refuse('nothing due');
      const amount = state.held[me] - keep;
      state.held[me] = keep;
      state.cash -= amount;
      return accept({ amount });
    },
  };
}

// HourlyCertificates.sol. Balances and matched power are kept by hour and person.
export function certificates(feed) {
  const state = {
    plants: [],
    taken: new Set(), // meters already in use
    issued: new Set(),
    balance: {},
    meter: {},
    matched: {},
  };
  const keyOf = (hour, who) => hour + ':' + who;
  const balance = (hour, who) => state.balance[keyOf(hour, who)] || 0n;
  const matched = (who, hour) => state.matched[keyOf(hour, who)] || 0n;
  const setBalance = (hour, who, kwh) => {
    state.balance[keyOf(hour, who)] = kwh;
  };
  return {
    state,
    balance,
    matched,
    addPlant(from, owner, meter) {
      if (from !== 'registrar') return refuse('only registrar');
      if (state.taken.has(meter)) return refuse('meter taken');
      state.taken.add(meter);
      state.plants.push({ owner, meter });
      return accept();
    },
    addUser(from, user, meter) {
      if (from !== 'registrar') return refuse('only registrar');
      if (state.taken.has(meter)) return refuse('meter taken');
      if (state.meter[user] || !meter) return refuse('already added');
      state.taken.add(meter);
      state.meter[user] = meter;
      return accept();
    },
    issue(plantId, hour) {
      const plant = state.plants[plantId];
      if (!plant) return refuse('no such plant');
      if (state.issued.has(keyOf(hour, plantId))) return refuse('already issued');
      const made = feed.read(plant.meter, hour);
      if (!made.ok) return made;
      if (made.value <= 0n) return refuse('nothing made');
      state.issued.add(keyOf(hour, plantId));
      setBalance(hour, plant.owner, balance(hour, plant.owner) + made.value);
      return accept({ kwh: made.value });
    },
    send(from, to, hour, kwh) {
      if (balance(hour, from) < kwh) return refuse('not enough');
      setBalance(hour, from, balance(hour, from) - kwh);
      setBalance(hour, to, balance(hour, to) + kwh);
      return accept();
    },
    use(who, hour, kwh) {
      if (!state.meter[who]) return refuse('no meter');
      if (balance(hour, who) < kwh) return refuse('not enough');
      const used = feed.read(state.meter[who], hour);
      if (!used.ok) return used;
      if (used.value <= 0n || matched(who, hour) + kwh > used.value) return refuse('more than you used');
      setBalance(hour, who, balance(hour, who) - kwh);
      state.matched[keyOf(hour, who)] = matched(who, hour) + kwh;
      return accept();
    },
    // The share of someone's power that was matched, in hundredths of a percent.
    score(who, firstHour, hourCount) {
      let used = 0n;
      let clean = 0n;
      for (let hour = firstHour; hour < firstHour + hourCount; hour++) {
        const reading = feed.read(state.meter[who], hour);
        if (!reading.ok) return reading;
        if (reading.value > 0n) used += reading.value;
        clean += matched(who, hour);
      }
      return accept({ value: used === 0n ? 0n : (clean * 10000n) / used });
    },
  };
}

// FlexContract.sol. Side 0 is the grid, 1 is the site.
// terms: { kw, rate, penalty, maxHours, notice, lastHour, meterSeries }
export function flex(clock, feed, terms) {
  const BASELINE_DAYS = 10;
  const LOOK_BACK = 30;
  const state = {
    joined: [false, false],
    called: new Set(),
    settled: new Set(),
    open: 0, // called hours not settled yet
    budget: 0n,
    deposit: 0n,
    credit: [0n, 0n],
    cash: 0n,
  };
  // What the site used in the same hour of its last ten days without an event, on average.
  const baseline = hour => {
    let sum = 0n;
    let found = 0;
    for (let day = 1; day <= LOOK_BACK && found < BASELINE_DAYS; day++) {
      const sameHour = hour - day * 24;
      if (state.called.has(sameHour)) continue;
      const reading = feed.read(terms.meterSeries, sameHour);
      if (!reading.ok) return reading;
      if (reading.value > 0n) sum += reading.value;
      found++;
    }
    return found === BASELINE_DAYS ? accept({ value: sum / BigInt(BASELINE_DAYS) }) : refuse('not enough history');
  };
  return {
    state,
    terms,
    baseline,
    // The grid puts in the most it could owe, and the site the most it could be fined.
    join(me) {
      if (me !== 0 && me !== 1) return refuse('only the two sides');
      if (state.joined[me]) return refuse('already joined');
      state.joined[me] = true;
      const most = perMwh => (terms.kw * BigInt(terms.maxHours) * perMwh) / 1000n;
      const amount = most(me === 0 ? terms.rate : terms.penalty);
      if (me === 0) state.budget = amount;
      else state.deposit = amount;
      state.cash += amount;
      return accept();
    },
    call(me, hour) {
      if (me !== 0) return refuse('only the grid');
      if (!state.joined[0] || !state.joined[1]) return refuse('not started');
      if (hour > terms.lastHour) return refuse('after the end');
      if (hour * HOUR < clock.t + terms.notice) return refuse('not enough notice');
      if (state.called.has(hour)) return refuse('already called');
      if (state.called.size >= terms.maxHours) return refuse('no hours left');
      state.called.add(hour);
      state.open++;
      return accept();
    },
    settle(hour) {
      if (!state.called.has(hour)) return refuse('not called');
      if (state.settled.has(hour)) return refuse('already settled');
      const reading = feed.read(terms.meterSeries, hour);
      if (!reading.ok) return reading;
      const normal = baseline(hour);
      if (!normal.ok) return normal;
      const used = reading.value > 0n ? reading.value : 0n;
      state.settled.add(hour);
      state.open--;
      const saved = normal.value > used ? normal.value - used : 0n;
      const dropped = smaller(saved, terms.kw); // no extra pay for more than was promised
      const earned = (dropped * terms.rate) / 1000n;
      const fined = ((terms.kw - dropped) * terms.penalty) / 1000n;
      state.budget -= earned;
      state.deposit -= fined;
      state.credit[1] += earned;
      state.credit[0] += fined;
      return accept({ baseline: normal.value, used, dropped, earned, fined });
    },
    finish() {
      if (clock.hour <= terms.lastHour) return refuse('not over');
      if (state.open) return refuse('hours still open');
      if (state.budget + state.deposit === 0n) return refuse('nothing left');
      state.credit[0] += state.budget;
      state.credit[1] += state.deposit;
      state.budget = 0n;
      state.deposit = 0n;
      return accept();
    },
    withdraw(me) {
      const amount = state.credit[me] || 0n;
      if (amount === 0n) return refuse('nothing due');
      state.credit[me] = 0n;
      state.cash -= amount;
      return accept({ amount });
    },
  };
}

// ChainlinkFeed.sol. It answers for one series, and `other` answers for every other one.
// options: { owner, series, wait, lowest, highest }
export function chainlinkFeed(clock, other, { owner, series, wait, lowest, highest }) {
  const prices = new Map();
  const isFinal = hour => clock.t >= (hour + 1) * HOUR + wait;
  // Saves one price from a report. Returns what happened, or null if nothing changed.
  const save = (hour, value, askedAt) => {
    const saved = prices.get(hour);
    if (!saved) {
      prices.set(hour, { value, askedAt });
      return ['Priced', hour, value];
    }
    // Reports can arrive out of order. An older one never replaces a newer one.
    if (saved.askedAt >= askedAt) return null;
    const before = saved.value;
    if (isFinal(hour)) return before === value ? null : ['TooLate', hour, value];
    Object.assign(saved, { value, askedAt });
    return before === value ? null : ['Corrected', hour, before, value];
  };
  return {
    prices,
    isFinal,
    onReport(from, workflowOwner, firstHour, askedAt, values) {
      if (from !== 'forwarder') return refuse('only the forwarder');
      if (owner && workflowOwner !== owner) return refuse('not our workflow');
      if (values.some(value => value < lowest || value > highest)) return refuse('price out of range');
      const events = values.map((value, i) => save(firstHour + i, value, askedAt)).filter(Boolean);
      return accept({ events });
    },
    read(askedSeries, hour) {
      if (askedSeries !== series) return other.read(askedSeries, hour);
      const saved = prices.get(hour);
      return saved && isFinal(hour) ? accept({ value: saved.value }) : refuse('not final');
    },
  };
}

// What a Chainlink network does with its nodes' answers. It can lose up to a third of them, and it needs this many to match.
export { quorum };
export function agree(answers) {
  const needed = quorum(answers.length);
  return answers.find(answer => answers.filter(other => other === answer).length >= needed) ?? null;
}
