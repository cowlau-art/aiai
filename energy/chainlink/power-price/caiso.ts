// Reads day-ahead power prices from CAISO, California's grid operator. Prices are public and need no key.
import { strFromU8, unzipSync } from 'fflate';

const HOUR = 3600;

// CAISO wants times like 20261005T07:00-0000.
const stamp = (hour: number) => new Date(hour * HOUR * 1000).toISOString().slice(0, 16).replace(/-/g, '') + '-0000';

export const url = (node: string, from: number, to: number) =>
  `https://oasis.caiso.com/oasisapi/SingleZip?resultformat=6&queryname=PRC_LMP&version=12&market_run_id=DAM&node=${node}&startdatetime=${stamp(from)}&enddatetime=${stamp(to)}`;

// "47.23799" dollars becomes 47237990 millionths. Working on the digits avoids rounding, so every node gets the same number.
export function micros(text: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) throw new Error(`not a price: ${text}`);
  const value = BigInt(m[2] + (m[3] ?? '').slice(0, 6).padEnd(6, '0'));
  return m[1] ? -value : value;
}

// Unpacks CAISO's answer and returns the prices for each hour from `from` up to `to`, stopping at the first one that's missing.
export function prices(zip: Uint8Array, node: string, from: number, to: number): bigint[] {
  const file = Object.values(unzipSync(zip))[0];
  if (!file) throw new Error('CAISO sent an empty file');
  const text = strFromU8(file).trim();
  // CAISO reports problems as XML, even inside a file named .csv.
  if (text.startsWith('<')) throw new Error(`CAISO said: ${/ERR_DESC>([^<]*)/.exec(text)?.[1] ?? 'no'}`);
  const [head, ...rows] = text.split(/\r?\n/).map(line => line.split(','));
  const at = (column: string) => {
    const i = head.indexOf(column);
    if (i < 0) throw new Error(`CAISO’s file has no ${column} column`);
    return i;
  };
  const [start, place, type, value] = ['INTERVALSTARTTIME_GMT', 'NODE', 'LMP_TYPE', 'MW'].map(at);
  const found = new Map<number, bigint>();
  for (const row of rows) {
    if (row[place] !== node || row[type] !== 'LMP') continue; // LMP is the full price. The other rows are its parts.
    const hour = Date.parse(row[start].replace('-00:00', 'Z')) / 1000 / HOUR;
    if (!Number.isInteger(hour)) throw new Error(`not a whole hour: ${row[start]}`);
    if (found.has(hour)) throw new Error(`two prices for ${row[start]}`);
    found.set(hour, micros(row[value]));
  }
  const out: bigint[] = [];
  for (let hour = from; hour < to && found.has(hour); hour++) out.push(found.get(hour)!);
  return out;
}
