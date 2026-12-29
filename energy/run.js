// Runs a power agreement through the year of market data, with both sides doing what they'd normally do: paying bills,
// topping up their collateral, and waiting for prices.
import { sayWhole } from '../src/shared.js';
import { PRICE, agreement, fromCents } from './agreement.js';
import { DAY, HOUR, clock } from './model.js';
import { absolute, cash, data, microdollars } from './page.js';
import { HOURS, START } from './year.js';

export const MARKET = data.price.SP15.map(microdollars);
const FARM = 1;

export function startYear(deal) {
  const { size, margin, missing } = deal;
  const collateral = fromCents(margin.amount);
  const output = data[size.fuel + 'SP15'];
  // Hours from the first up to the second, set by the "make trouble" buttons.
  let missingHours = [0, 0];
  let stormHours = [0, 0];
  const isIn = ([from, to], hour) => hour >= from && hour < to;
  const feed = {
    read(series, hour) {
      if (isIn(missingHours, hour)) return { ok: false, why: 'not final' };
      const i = hour - START;
      if (series === PRICE) return { ok: true, value: MARKET[i] };
      // Anything else is the farm's meter.
      const kwh = isIn(stormHours, hour) ? 0 : Math.round(output[i] * size.mw * HOURS * 1000);
      return { ok: true, value: BigInt(kwh) };
    },
  };
  const time = clock(START - 1);
  const model = agreement(time, feed, deal, START);
  const { state } = model;
  model.join(0);
  model.join(FARM);

  const run = {
    model,
    names: ['You', `The ${size.fuel} farm`],
    log: [], // newest first
    days: [], // what the farm owed you each day, in dollars
    firstHours: {}, // when each clause first did something
    last: null, // the result of the last hour
    paidToYou: 0n,
    isStuck: false, // waiting for a price the deal has no rule for
    isFarmBroke: false,
    disputedBill: null, // the bill that's with the judge
    note(text, isBad = false) {
      run.log.unshift({ nextHour: state.nextHour, text, isBad });
    },
    setStorm(from, to) {
      stormHours = [from, to];
    },
    setMissing(from, to) {
      missingHours = [from, to];
    },
    settleUp() {
      payBills();
      if (state.status !== 'Live') return;
      for (const side of [0, 1]) if (state.calledAt[side]) answerCall(side);
    },
    step,
  };
  const markFirst = clause => {
    run.firstHours[clause] ??= state.nextHour;
  };

  function payBills() {
    while (state.paidBills < state.bills.length) {
      const result = model.pay();
      if (!result.ok) return; // still open to dispute
      const { bill, toBuyer, short } = result;
      const paid = absolute(toBuyer) - short;
      run.paidToYou += toBuyer > 0n ? paid : -paid;
      let outcome = 'nobody owes anything';
      if (toBuyer > 0n) outcome = `the farm pays you ${cash(paid)}`;
      if (toBuyer < 0n) outcome = `you pay the farm ${cash(paid)}`;
      run.note(`Bill ${bill + 1}: ${outcome}.${short ? ` ${cash(short)} goes unpaid.` : ''}`, short > 0n);
    }
  }

  function answerCall(side) {
    markFirst('margin');
    if (side === FARM && run.isFarmBroke) {
      if (model.endForNoTopUp(0).ok)
        run.note('The farm never topped up, so you end the deal and keep what’s left of its minimum.', true);
      return;
    }
    const held = state.held[side];
    const amount = collateral - held;
    model.topUp(side, amount);
    run.note(`${run.names[side]} fell to ${cash(held)} and ${side === FARM ? 'adds' : 'add'} ${cash(amount)}.`);
  }

  // Runs one hour. Returns whether the deal can go on.
  function step() {
    if (state.status !== 'Live' || run.disputedBill !== null) return false;
    const hour = state.nextHour;
    const hourEnds = (hour + 1) * HOUR;
    time.t = Math.max(time.t, hourEnds);
    run.settleUp();
    if (state.status !== 'Live') return false;
    let result = model.hour();
    if (!result.ok && result.why === 'waiting for data') {
      time.t = hourEnds + missing * DAY;
      result = model.hour();
    }
    if (!result.ok) {
      if (!run.isStuck) run.note('The price never came, and this deal doesn’t say what to do. Everything waits.', true);
      run.isStuck = true;
      return false;
    }
    run.isStuck = false;
    run.last = result;
    const day = Math.floor((hour - START) / 24);
    run.days[day] = (run.days[day] || 0) + Number(result.toBuyer) / 1e6;
    for (const clause in result.did) run.firstHours[clause] ??= hour;

    const bill = state.bills.at(-1);
    if (bill && bill.madeAt === time.t && bill.damages > 0n) {
      run.firstHours.promise ??= hour;
      const mwh = kwh => sayWhole(Math.round(Number(kwh) / 1000));
      run.note(
        `The farm made ${mwh(bill.made)} of the ${mwh(bill.target)} MWh it promised. ${cash(bill.damages)} goes on the bill.`,
      );
    }
    if (state.status === 'Over') {
      run.note(`The deal is over after ${sayWhole(state.nextHour - START)} hours.`);
      time.t += 61 * DAY; // past the longest time a bill can be disputed
      run.settleUp();
    }
    return state.status === 'Live';
  }
  return run;
}
