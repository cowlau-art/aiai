// A year of power for one data center, hour by hour, on real prices and real solar and wind output.
export const HOURS = 8760,
  START = 1761980400 / 3600; // November 1, 2025, midnight in California
const SPRING = 3051,
  MONTHS = ['Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'],
  LEN = [30, 31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31];
export function local(i) {
  // California clock time. The clocks go back on November 2 and forward on March 8.
  const x = i >= 26 && i < SPRING ? i - 1 : i,
    day = Math.floor(x / 24);
  let m = 0,
    d = day;
  while (d >= LEN[m]) d -= LEN[m++];
  return { day, hour: x % 24, month: m, label: `${MONTHS[m]} ${d + 1}` };
}
export const say = h => (h === 0 ? 'midnight' : h === 12 ? 'noon' : h < 12 ? `${h} am` : `${h - 12} pm`);
export { MONTHS };

export function load(raw) {
  const ints = s => s.split(',').map(Number),
    out = { price: { SP15: ints(raw.priceSP15).map(x => x / 100), NP15: ints(raw.priceNP15).map(x => x / 100) } };
  // Output scaled so each profile adds up to 1 over the year. Solar farms draw a little power at night, which counts as zero.
  for (const k of ['solarSP15', 'windSP15', 'windNP15']) {
    const v = ints(raw[k]).map(x => Math.max(0, x)),
      sum = v.reduce((a, b) => a + b, 0);
    out[k] = v.map(x => x / sum);
  }
  return out;
}

// solar and wind: MWh bought over the year, as a share of what the data center uses. battery: MW, with four hours of storage.
export function year(data, o) {
  const {
    mw = 100,
    solar = 0,
    wind = 0,
    zone = 'SP15',
    battery = 0,
    solarPrice = 0,
    windPrice = 0,
    flexMw = 0,
    trigger = Infinity,
  } = o;
  const P = data.price.SP15,
    Pw = data.price[zone],
    sun = data.solarSP15,
    air = data['wind' + zone],
    need = mw * HOURS,
    cap = battery * 4;
  const clean = new Float64Array(HOURS),
    gen = new Float64Array(HOURS),
    M = MONTHS.map(() => ({ open: 0, net: 0 }));
  let stored = 0,
    used = 0,
    got = 0,
    open = 0,
    solarSwap = 0,
    windSwap = 0,
    shift = 0,
    saved = 0,
    flexHours = 0,
    made = 0;
  for (let i = 0; i < HOURS; i++) {
    const drop = P[i] >= trigger ? flexMw : 0,
      L = mw - drop,
      s = sun[i] * solar * need,
      w = air[i] * wind * need,
      g = s + w,
      m = M[local(i).month];
    let x = g;
    if (g > L) {
      const c = Math.min(g - L, battery, (cap - stored) / 0.85);
      stored += c * 0.85;
      x -= c;
      shift -= c * P[i];
      m.net += c * P[i];
    } else {
      const d = Math.min(L - g, battery, stored);
      stored -= d;
      x += d;
      shift += d * P[i];
      m.net -= d * P[i];
    }
    const a = s * (P[i] - solarPrice),
      b = w * (Pw[i] - windPrice);
    gen[i] = g;
    clean[i] = Math.min(x, L) / L;
    got += Math.min(x, L);
    used += L;
    made += g;
    open += mw * P[i];
    solarSwap += a;
    windSwap += b;
    saved += drop * P[i];
    if (drop) flexHours++;
    m.open += mw * P[i];
    m.net += L * P[i] - a - b;
  }
  const net = open - saved - solarSwap - windSwap - shift;
  return {
    clean,
    gen,
    months: M,
    used,
    hourly: got / used,
    yearly: made / used,
    open,
    net,
    solarSwap,
    windSwap,
    shift,
    saved,
    flexHours,
    perMwh: net / used,
    openPerMwh: open / need,
  };
}
export function capture(price, shape) {
  let a = 0;
  for (let i = 0; i < HOURS; i++) a += price[i] * shape[i];
  return a;
}
