// "Prove it was clean": energy/contracts/HourlyCertificates.sol on one real June day of solar, sized to make as much as
// the data center uses that day.
import { $, data } from '../page.js';
import { certificates, clock, feed } from '../model.js';
import { START, say } from '../year.js';
import { indexOf, reportTwice } from './market.js';

const YOU = 'you';
const USED = 100_000n; // kWh the data center uses each hour
const HOURS_OF_DAY = Array.from({ length: 24 }, (_, hour) => hour);

const dayStart = indexOf('Jun 15', 0);
const hourOf = hour => START + dayStart + hour;
const sunlight = data.solarSP15.slice(dayStart, dayStart + 24);
const daylight = sunlight.reduce((sum, share) => sum + share, 0);
const made = sunlight.map(share => BigInt(Math.round((share / daylight) * 2400) * 1000)); // kWh, 2,400 MWh in all

let model;
const OPENING =
  '<p>It’s June 15. Your solar farm made exactly as much as the data center used that day. On paper, that’s <b>100% clean</b>.</p>';

function restart() {
  const meters = feed(clock(hourOf(25)));
  model = certificates(meters);
  model.addPlant('registrar', YOU, 'sun');
  model.addUser('registrar', YOU, 'site');
  for (const hour of HOURS_OF_DAY) {
    reportTwice(meters, 'sun', hourOf(hour), made[hour]);
    reportTwice(meters, 'site', hourOf(hour), USED);
    model.issue(0, hourOf(hour));
  }
  return OPENING;
}

const refusal = (why, lesson) => `<p class="bad">Refused: ${why}.</p><p>${lesson}</p>`;
const ACTIONS = [
  {
    label: 'Cover midnight with noon’s certificates',
    run: () =>
      refusal(
        model.use(YOU, hourOf(0), USED).why,
        'You hold no certificates stamped midnight. The ones from noon don’t count there.',
      ),
  },
  {
    label: 'Cover noon',
    run() {
      const result = model.use(YOU, hourOf(12), USED);
      return result.ok
        ? '<p>Done. Noon is covered, and those certificates are used up.</p>'
        : refusal(result.why, 'Noon is already covered. You can’t claim the same hour twice.');
    },
  },
  {
    label: 'Cover every hour you can',
    run() {
      for (const hour of HOURS_OF_DAY.map(hourOf)) {
        const held = model.balance(hour, YOU);
        const uncovered = USED - model.matched(YOU, hour);
        if (held && uncovered) model.use(YOU, hour, held < uncovered ? held : uncovered);
      }
      return '<p>That’s everything you can honestly claim. The orange is left over. You could sell it to someone who runs at noon.</p>';
    },
  },
  { label: 'Start again', run: restart },
];

function draw(message) {
  $('day').innerHTML = chart();
  const score = Number(model.score(YOU, hourOf(0), 24).value) / 100;
  $('certSay').innerHTML = `${message}<p>Matched hour by hour: <b>${score.toFixed(0)}%</b></p>`;
}

function chart() {
  const WIDTH = 640;
  const HEIGHT = 330;
  const used = Number(USED);
  const top = Math.max(...made.map(Number), used);
  const barWidth = (WIDTH - 20) / 24;
  const y = kwh => HEIGHT - 28 - (kwh / top) * (HEIGHT - 50);
  const column = hour => {
    const x = 10 + hour * barWidth;
    const held = Number(model.balance(hourOf(hour), YOU));
    const covered = Number(model.matched(YOU, hourOf(hour)));
    const bar = (from, to, color) =>
      `<rect x="${x + 1}" y="${y(to)}" width="${barWidth - 2}" height="${y(from) - y(to)}" fill="${color}"/>`;
    const label =
      hour % 6 === 0 ? `<text x="${x + barWidth / 2}" y="${HEIGHT - 8}" text-anchor="middle">${say(hour)}</text>` : '';
    return `<g><title>${say(hour)}: ${covered / 1000} of ${used / 1000} MWh covered, ${held / 1000} MWh of certificates held</title>${bar(0, used, '#d5e1ee')}${bar(0, covered, '#1763c6')}${bar(covered, covered + held, '#ffc08f')}${label}</g>`;
  };
  return `<svg class="c" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Power used and certificates held for each hour of the day">${HOURS_OF_DAY.map(column).join('')}</svg>`;
}

$('certBtns').innerHTML = ACTIONS.map(
  ({ label }, i) => `<button class="${i ? 'q' : ''}" data-i="${i}">${label}</button>`,
).join('');
$('certBtns').onclick = event => {
  const button = event.target.closest('button');
  if (button) draw(ACTIONS[button.dataset.i].run());
};
draw(restart());
