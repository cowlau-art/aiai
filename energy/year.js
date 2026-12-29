// A year of power for one data center, hour by hour, on real prices and real solar and wind output.
export const HOURS = 8760;
export const START = Date.UTC(2025, 10, 1, 7) / 3600e3; // November 1, 2025, midnight in California, in hours since 1970
export const MONTHS = ['Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'];
export const MONTH_LENGTHS = [30, 31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31];

// The hours when the clocks change: back on November 2 and forward on March 8.
const CLOCKS_BACK = 26;
const CLOCKS_FORWARD = 3051;

// California clock time for hour i of the year.
export function local(i) {
  const isStandardTime = i >= CLOCKS_BACK && i < CLOCKS_FORWARD;
  const clockHour = isStandardTime ? i - 1 : i;
  const day = Math.floor(clockHour / 24);
  let month = 0;
  let dayOfMonth = day;
  while (dayOfMonth >= MONTH_LENGTHS[month]) dayOfMonth -= MONTH_LENGTHS[month++];
  return { day, hour: clockHour % 24, month, label: `${MONTHS[month]} ${dayOfMonth + 1}` };
}
export function say(hour) {
  if (hour === 0) return 'midnight';
  if (hour === 12) return 'noon';
  return hour < 12 ? `${hour} am` : `${hour - 12} pm`;
}

// Unpacks caiso.json. Prices are in dollars. Each output profile is scaled so it adds up to 1 over the year.
export function load(raw) {
  const numbers = text => text.split(',').map(Number);
  const dollars = text => numbers(text).map(cents => cents / 100);
  const profile = text => {
    const output = numbers(text).map(mw => Math.max(0, mw)); // solar farms draw a little power at night, which counts as zero
    const total = output.reduce((sum, mw) => sum + mw, 0);
    return output.map(mw => mw / total);
  };
  return {
    price: { SP15: dollars(raw.priceSP15), NP15: dollars(raw.priceNP15) },
    solarSP15: profile(raw.solarSP15),
    windSP15: profile(raw.windSP15),
    windNP15: profile(raw.windNP15),
  };
}

const BATTERY_HOURS = 4; // how long a full battery lasts
const BATTERY_EFFICIENCY = 0.85; // the share of what goes in that comes back out

// Runs the year. `mw` is what the data center uses. `solar` and `wind` are the MWh bought over the year, as a share of what
// it uses. `battery` is in MW. When power costs more than `trigger`, the data center uses `flexMw` less.
export function year(
  data,
  {
    mw = 100,
    solar = 0,
    wind = 0,
    zone = 'SP15',
    battery = 0,
    solarPrice = 0,
    windPrice = 0,
    flexMw = 0,
    trigger = Infinity,
  },
) {
  const prices = data.price.SP15; // where the data center and the solar farm are
  const windPrices = data.price[zone];
  const windProfile = data['wind' + zone];
  const yearlyUse = mw * HOURS;
  const capacity = battery * BATTERY_HOURS;

  const clean = new Float64Array(HOURS); // the share of each hour's use that was covered
  const months = MONTHS.map(() => ({ open: 0, net: 0 }));
  let stored = 0;
  let used = 0;
  let covered = 0;
  let made = 0;
  let open = 0; // the bill at the market price
  let solarSwap = 0; // what the contracts pay the data center, or cost it if negative
  let windSwap = 0;
  let shift = 0; // what the battery earned
  let saved = 0;
  let flexHours = 0;

  for (let i = 0; i < HOURS; i++) {
    const price = prices[i];
    const month = months[local(i).month];
    const drop = price >= trigger ? flexMw : 0;
    const load = mw - drop;
    const solarMwh = data.solarSP15[i] * solar * yearlyUse;
    const windMwh = windProfile[i] * wind * yearlyUse;
    const output = solarMwh + windMwh;

    let available = output;
    if (output > load) {
      const charge = Math.min(output - load, battery, (capacity - stored) / BATTERY_EFFICIENCY);
      stored += charge * BATTERY_EFFICIENCY;
      available -= charge;
      shift -= charge * price;
      month.net += charge * price;
    } else {
      const discharge = Math.min(load - output, battery, stored);
      stored -= discharge;
      available += discharge;
      shift += discharge * price;
      month.net -= discharge * price;
    }

    // The farm pays the difference when the market is above the fixed price, and the other way around.
    const fromSolar = solarMwh * (price - solarPrice);
    const fromWind = windMwh * (windPrices[i] - windPrice);
    clean[i] = Math.min(available, load) / load;
    covered += Math.min(available, load);
    used += load;
    made += output;
    open += mw * price;
    solarSwap += fromSolar;
    windSwap += fromWind;
    saved += drop * price;
    if (drop) flexHours++;
    month.open += mw * price;
    month.net += load * price - fromSolar - fromWind;
  }
  const net = open - saved - solarSwap - windSwap - shift;
  return {
    clean,
    months,
    used,
    hourly: covered / used,
    yearly: made / used,
    open,
    net,
    windSwap,
    saved,
    flexHours,
    perMwh: net / used,
    openPerMwh: open / yearlyUse,
  };
}

// What a profile's output sold for on average, in dollars per MWh.
export function capture(prices, profile) {
  let average = 0;
  for (let i = 0; i < HOURS; i++) average += prices[i] * profile[i];
  return average;
}
