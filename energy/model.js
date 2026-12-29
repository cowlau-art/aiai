// The same rules as the contracts in energy/contracts, in JavaScript, so they can be played in a browser.
// test/energy.test.js runs random histories through both and compares every step.
// Money, prices and energy are BigInt, in the units described in contracts/Base.sol. Hours are plain numbers.
const no = why => ({ ok: false, why }),
  yes = (extra = {}) => ({ ok: true, ...extra });
const min = (a, b) => (a < b ? a : b),
  abs = a => (a < 0n ? -a : a);

export function clock(hour = 0) {
  return {
    t: hour * 3600,
    get hour() {
      return Math.floor(this.t / 3600);
    },
  };
}

export function feed(clk) {
  const R = new Map(),
    key = (s, h) => s + ':' + h;
  return {
    R,
    report(i, series, hour, value) {
      if (!(i >= 0 && i < 3)) return no('only reporters');
      if (clk.hour <= hour) return no('hour not over');
      const k = key(series, hour),
        r = R.get(k) || [null, null, null];
      if (r[i] !== null) return no('already reported');
      r[i] = BigInt(value);
      R.set(k, r);
      return yes();
    },
    read(series, hour) {
      const [a, b, c] = R.get(key(series, hour)) || [null, null, null];
      if (a !== null && a === b) return yes({ value: a });
      if (b !== null && b === c) return yes({ value: b });
      if (a !== null && a === c) return yes({ value: c });
      if (a === null || b === null || c === null) return no('not final');
      return yes({ value: [a, b, c].sort((x, y) => (x < y ? -1 : 1))[1] });
    },
  };
}

// The four sums the contract uses to judge a price.
export function sums(orders, p) {
  const s = { above: 0n, demand: 0n, below: 0n, supply: 0n };
  for (const o of orders)
    if (o.buy) {
      if (o.limit > p) s.above += o.mwh;
      if (o.limit >= p) s.demand += o.mwh;
    } else {
      if (o.limit < p) s.below += o.mwh;
      if (o.limit <= p) s.supply += o.mwh;
    }
  return s;
}
// Finds the one price the contract will accept. Only an order's own limit, or zero, can be it.
export function findPrice(orders) {
  const c = [0n, ...new Set(orders.map(o => o.limit))].sort((a, b) => (a < b ? -1 : 1));
  return c.find(p => {
    const s = sums(orders, p);
    return s.above <= s.supply && (s.demand > s.below || p === 0n);
  });
}
export function auction(clk, fd, hour, bond) {
  const S = { orders: [], credit: {}, cleared: false, settled: false, price: 0n, volume: 0n, cash: 0n };
  const add = (w, x) => {
    S.credit[w] = (S.credit[w] || 0n) + x;
  };
  return {
    state: S,
    order(who, buy, limit, mwh) {
      if (clk.hour >= hour) return no('closed');
      if (S.cleared) return no('already cleared');
      if (S.orders.some(o => o.who === who)) return no('one order each');
      if (S.orders.length >= 64) return no('full');
      if (!(mwh > 0n && mwh <= 10n ** 6n && limit <= 10n ** 12n)) return no('bad order');
      S.orders.push({ who, buy, limit, mwh, filled: 0n });
      S.cash += (buy ? limit : bond) * mwh;
      return yes();
    },
    clear(p) {
      if (clk.hour < hour) return no('still open');
      if (S.cleared) return no('already cleared');
      const { above, demand, below, supply } = sums(S.orders, p);
      if (above > supply) return no('price too low');
      if (!(demand > below || p === 0n)) return no('price too high');
      S.cleared = true;
      S.price = p;
      S.volume = min(demand, supply);
      let buyLeft = S.volume - above,
        sellLeft = S.volume - below;
      for (const o of S.orders) {
        let fill = 0n;
        if (o.buy ? o.limit > p : o.limit < p) fill = o.mwh;
        else if (o.limit === p) {
          fill = min(o.mwh, o.buy ? buyLeft : sellLeft);
          if (o.buy) buyLeft -= fill;
          else sellLeft -= fill;
        }
        o.filled = fill;
        add(o.who, o.buy ? o.limit * o.mwh - p * fill : bond * (o.mwh - fill));
      }
      return yes({ volume: S.volume });
    },
    settle() {
      if (!S.cleared) return no('not cleared');
      if (S.settled) return no('already settled');
      const pays = [];
      let pot = 0n;
      for (const o of S.orders)
        if (!o.buy && o.filled > 0n) {
          const r = fd.read(o.who, hour);
          if (!r.ok) return r;
          const want = o.filled * 1000n,
            got = r.value <= 0n ? 0n : min(r.value, want),
            all = (S.price + bond) * o.filled,
            earned = ((S.price + bond) * got) / 1000n;
          pays.push([o.who, earned]);
          pot += all - earned;
          o.delivered = got;
        }
      S.settled = true;
      S.pot = pot;
      let seen = 0n;
      for (const [w, x] of pays) add(w, x);
      for (const o of S.orders)
        if (o.buy && o.filled > 0n) {
          add(o.who, (pot * (seen + o.filled)) / S.volume - (pot * seen) / S.volume);
          seen += o.filled;
        }
      return yes({ pot });
    },
    withdraw(who) {
      const x = S.credit[who] || 0n;
      if (x === 0n) return no('nothing due');
      S.credit[who] = 0n;
      S.cash -= x;
      return yes({ amount: x });
    },
  };
}

// t: { strike, firstHour, hourCount, margin, minimum, cure, skipNegative, priceSeries, meterSeries }. Side 0 is the buyer, 1 is the farm.
export function swap(clk, fd, t) {
  const S = { status: 'Waiting', nextHour: t.firstHour, held: [0n, 0n], calledAt: [0, 0], shortfall: 0n, cash: 0n };
  const bad = me => me !== 0 && me !== 1,
    check = who => {
      if (S.held[who] >= t.minimum) S.calledAt[who] = 0;
      else if (!S.calledAt[who]) S.calledAt[who] = clk.t;
    };
  return {
    state: S,
    terms: t,
    join(me) {
      if (bad(me)) return no('only the two sides');
      if (S.status !== 'Waiting') return no('already started');
      if (S.held[me] !== 0n) return no('already joined');
      if (clk.hour >= t.firstHour) return no('too late');
      S.held[me] = t.margin;
      S.cash += t.margin;
      if (S.held[1 - me] > 0n) S.status = 'Live';
      return yes();
    },
    settle() {
      if (S.status !== 'Live') return no('not live');
      const p = fd.read(t.priceSeries, S.nextHour);
      if (!p.ok) return p;
      const m = fd.read(t.meterSeries, S.nextHour);
      if (!m.ok) return m;
      const kwh = m.value > 0n ? m.value : 0n,
        hour = S.nextHour++;
      const toBuyer = p.value < 0n && t.skipNegative ? 0n : ((p.value - t.strike) * kwh) / 1000n;
      const loser = toBuyer > 0n ? 1 : 0,
        owed = abs(toBuyer),
        paid = min(owed, S.held[loser]);
      S.held[loser] -= paid;
      S.held[1 - loser] += paid;
      if (paid < owed) {
        S.shortfall = owed - paid;
        S.status = 'Defaulted';
      } else if (S.nextHour === t.firstHour + t.hourCount) S.status = 'Done';
      else {
        check(loser);
        check(1 - loser);
      }
      return yes({ hour, price: p.value, kwh, toBuyer });
    },
    topUp(me, amount) {
      if (bad(me)) return no('only the two sides');
      if (S.status !== 'Live') return no('not live');
      if (amount <= 0n) return no('nothing sent');
      S.held[me] += amount;
      S.cash += amount;
      check(me);
      return yes();
    },
    terminate(me) {
      if (bad(me)) return no('only the two sides');
      const them = 1 - me;
      if (S.status !== 'Live') return no('not live');
      if (!S.calledAt[them]) return no('no margin call');
      if (clk.t < S.calledAt[them] + t.cure) return no('too early');
      const fee = min(S.held[them], t.minimum);
      S.held[them] -= fee;
      S.held[me] += fee;
      S.status = 'Defaulted';
      return yes({ fee });
    },
    withdraw(me) {
      if (bad(me)) return no('only the two sides');
      const keep = S.status === 'Live' ? t.margin : 0n;
      if (S.status === 'Waiting' && clk.hour < t.firstHour) return no('not yet');
      if (S.held[me] <= keep) return no('nothing due');
      const amount = S.held[me] - keep;
      S.held[me] = keep;
      S.cash -= amount;
      return yes({ amount });
    },
  };
}

export function certificates(fd) {
  const S = { plants: [], taken: new Set(), issued: new Set(), balance: {}, meter: {}, matched: {} };
  const k = (h, w) => h + ':' + w,
    bal = (h, w) => S.balance[k(h, w)] || 0n,
    hit = (w, h) => S.matched[k(h, w)] || 0n;
  return {
    state: S,
    balance: bal,
    matched: hit,
    addPlant(who, owner, meter) {
      if (who !== 'registrar') return no('only registrar');
      if (S.taken.has(meter)) return no('meter taken');
      S.taken.add(meter);
      S.plants.push({ owner, meter });
      return yes();
    },
    addUser(who, user, meter) {
      if (who !== 'registrar') return no('only registrar');
      if (S.taken.has(meter)) return no('meter taken');
      if (S.meter[user] || !meter) return no('already added');
      S.taken.add(meter);
      S.meter[user] = meter;
      return yes();
    },
    issue(p, h) {
      if (!S.plants[p]) return no('no such plant');
      if (S.issued.has(k(h, p))) return no('already issued');
      const r = fd.read(S.plants[p].meter, h);
      if (!r.ok) return r;
      if (r.value <= 0n) return no('nothing made');
      S.issued.add(k(h, p));
      S.balance[k(h, S.plants[p].owner)] = bal(h, S.plants[p].owner) + r.value;
      return yes({ kwh: r.value });
    },
    send(from, to, h, x) {
      if (bal(h, from) < x) return no('not enough');
      S.balance[k(h, from)] = bal(h, from) - x;
      S.balance[k(h, to)] = bal(h, to) + x;
      return yes();
    },
    use(who, h, x) {
      if (!S.meter[who]) return no('no meter');
      if (bal(h, who) < x) return no('not enough');
      const r = fd.read(S.meter[who], h);
      if (!r.ok) return r;
      if (!(r.value > 0n && hit(who, h) + x <= r.value)) return no('more than you used');
      S.balance[k(h, who)] = bal(h, who) - x;
      S.matched[k(h, who)] = hit(who, h) + x;
      return yes();
    },
    score(who, from, n) {
      let used = 0n,
        clean = 0n;
      for (let h = from; h < from + n; h++) {
        const r = fd.read(S.meter[who], h);
        if (!r.ok) return r;
        if (r.value > 0n) used += r.value;
        clean += hit(who, h);
      }
      return yes({ value: used === 0n ? 0n : (clean * 10000n) / used });
    },
  };
}

// t: { kw, rate, penalty, maxHours, notice, lastHour, meterSeries }. Side 0 is the grid, 1 is the site.
export function flex(clk, fd, t) {
  const S = {
    joined: [false, false],
    called: new Set(),
    settled: new Set(),
    open: 0,
    budget: 0n,
    deposit: 0n,
    credit: [0n, 0n],
    cash: 0n,
  };
  const M = {
    state: S,
    terms: t,
    join(me) {
      if (me !== 0 && me !== 1) return no('only the two sides');
      if (S.joined[me]) return no('already joined');
      S.joined[me] = true;
      const x = (t.kw * BigInt(t.maxHours) * (me ? t.penalty : t.rate)) / 1000n;
      if (me) S.deposit = x;
      else S.budget = x;
      S.cash += x;
      return yes();
    },
    call(me, h) {
      if (me !== 0) return no('only the grid');
      if (!S.joined[0] || !S.joined[1]) return no('not started');
      if (h > t.lastHour) return no('after the end');
      if (h * 3600 < clk.t + t.notice) return no('not enough notice');
      if (S.called.has(h)) return no('already called');
      if (S.called.size >= t.maxHours) return no('no hours left');
      S.called.add(h);
      S.open++;
      return yes();
    },
    baseline(h) {
      let sum = 0n,
        found = 0;
      for (let d = 1; d <= 30 && found < 10; d++) {
        const x = h - d * 24;
        if (S.called.has(x)) continue;
        const r = fd.read(t.meterSeries, x);
        if (!r.ok) return r;
        sum += r.value > 0n ? r.value : 0n;
        found++;
      }
      return found === 10 ? yes({ value: sum / 10n }) : no('not enough history');
    },
    settle(h) {
      if (!S.called.has(h)) return no('not called');
      if (S.settled.has(h)) return no('already settled');
      const r = fd.read(t.meterSeries, h);
      if (!r.ok) return r;
      const used = r.value > 0n ? r.value : 0n;
      const b = M.baseline(h);
      if (!b.ok) return b;
      S.settled.add(h);
      S.open--;
      const dropped = min(b.value > used ? b.value - used : 0n, t.kw);
      const earned = (dropped * t.rate) / 1000n,
        fined = ((t.kw - dropped) * t.penalty) / 1000n;
      S.budget -= earned;
      S.deposit -= fined;
      S.credit[1] += earned;
      S.credit[0] += fined;
      return yes({ baseline: b.value, used, dropped, earned, fined });
    },
    finish() {
      if (clk.hour <= t.lastHour) return no('not over');
      if (S.open) return no('hours still open');
      if (S.budget + S.deposit === 0n) return no('nothing left');
      S.credit[0] += S.budget;
      S.credit[1] += S.deposit;
      S.budget = S.deposit = 0n;
      return yes();
    },
    withdraw(me) {
      const x = S.credit[me] || 0n;
      if (x === 0n) return no('nothing due');
      S.credit[me] = 0n;
      S.cash -= x;
      return yes({ amount: x });
    },
  };
  return M;
}

// ChainlinkFeed.sol. o: { owner, series, wait, lowest, highest }. `other` answers for every other series.
export function chainlinkFeed(clk, other, o) {
  const P = new Map(),
    final = h => clk.t >= (h + 1) * 3600 + o.wait;
  return {
    prices: P,
    isFinal: final,
    onReport(from, owner, first, askedAt, values) {
      if (from !== 'forwarder') return no('only the forwarder');
      if (o.owner && owner !== o.owner) return no('not our workflow');
      if (values.some(v => v < o.lowest || v > o.highest)) return no('price out of range');
      const events = [];
      values.forEach((v, i) => {
        const h = first + i,
          p = P.get(h);
        if (!p) {
          P.set(h, { value: v, askedAt });
          events.push(['Priced', h, v]);
        } else if (p.askedAt < askedAt) {
          if (final(h)) {
            if (p.value !== v) events.push(['TooLate', h, v]);
            return;
          }
          if (p.value !== v) events.push(['Corrected', h, p.value, v]);
          p.value = v;
          p.askedAt = askedAt;
        }
      });
      return yes({ events });
    },
    read(series, h) {
      if (series !== o.series) return other.read(series, h);
      const p = P.get(h);
      return p && final(h) ? yes({ value: p.value }) : no('not final');
    },
  };
}
// What a Chainlink network does with its nodes' answers. It can lose up to a third of them, and it needs this many to match.
export const quorum = n => {
  const f = Math.floor((n - 1) / 3);
  return Math.floor((n + f) / 2) + 1;
};
export function agree(answers) {
  const need = quorum(answers.length);
  return answers.find(a => answers.filter(b => b === a).length >= need) ?? null;
}
