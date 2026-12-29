// Finding hours in the year of market data, and feeding readings to a model's feed.
import { HOURS, local, say } from '../year.js';

export function indexOf(label, hour) {
  for (let i = 0; i < HOURS; i++) {
    const time = local(i);
    if (time.label === label && time.hour === hour) return i;
  }
}
export const sayTime = i => {
  const { label, hour } = local(i);
  return `${label}, ${say(hour)}`;
};
// Two matching reports make a reading final.
export function reportTwice(feed, series, hour, value) {
  feed.report(0, series, hour, value);
  feed.report(1, series, hour, value);
}
