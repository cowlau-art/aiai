// "Get paid to use less": one event under energy/contracts/FlexContract.sol.
import { $, DOLLAR, absolute, cash, setOutput } from '../page.js';
import { HOUR, clock, feed, flex } from '../model.js';
import { START } from '../year.js';
import { reportTwice } from './market.js';

const NORMAL_MW = 100;
const PROMISED_MW = 20;
const BASELINE_DAYS = 10;
const EVENT = START + 12 * 24 + 19; // 7 pm, with more than ten days before it

function draw() {
  const dropped = Number($('drop').value);
  const burned = Number($('burn').value); // extra power used on the days before, to raise the baseline
  setOutput('drop', dropped + ' MW');
  setOutput('burn', burned + ' MW');

  const time = clock(EVENT - 12);
  const meter = feed(time);
  const model = flex(time, meter, {
    kw: BigInt(PROMISED_MW) * 1000n,
    rate: 500n * DOLLAR,
    penalty: 250n * DOLLAR,
    maxHours: 1,
    notice: HOUR,
    lastHour: EVENT,
    meterSeries: 'site',
  });
  model.join(0);
  model.join(1);
  model.call(0, EVENT);
  time.t = (EVENT + 1) * HOUR;
  const use = [...Array(BASELINE_DAYS).fill(NORMAL_MW + burned), NORMAL_MW - dropped];
  use.forEach((mw, i) => reportTwice(meter, 'site', EVENT - (BASELINE_DAYS - i) * 24, BigInt(mw) * 1000n));
  const result = model.settle(EVENT);

  $('flexChart').innerHTML = chart(use, Number(result.baseline) / 1000);
  const net = result.earned - result.fined;
  const counted = Number(result.dropped) / 1000;
  const fine = result.fined ? `, less a ${cash(result.fined)} fine for what you missed` : '';
  $('flexSay').innerHTML =
    `<p>The contract counts <b>${counted} MW</b> and pays ${cash(result.earned)}${fine}. You ${net < 0n ? 'lose' : 'get'} <b>${cash(absolute(net))}</b>.</p>` +
    lesson({ dropped, burned, counted });
}

function lesson({ dropped, burned, counted }) {
  const invented = counted - Math.min(dropped, PROMISED_MW);
  if (burned && invented > 0)
    return `<p class="bad">${invented} MW of that never happened. You raised your own baseline by wasting power. The code did what it was told. Catching this takes a better baseline, or a person looking.</p>`;
  if (burned)
    return `<p>Burning extra didn’t earn you anything this time, because ${PROMISED_MW} MW is the most it pays for. Now drop less than you promised.</p>`;
  if (dropped > PROMISED_MW) return '<p>You dropped more than you promised. There’s no extra pay for that.</p>';
  return dropped < PROMISED_MW ? `<p>You promised ${PROMISED_MW}.</p>` : '<p>You kept your promise.</p>';
}

function chart(use, baseline) {
  const WIDTH = 640;
  const HEIGHT = 330;
  const HIGHEST_MW = 130;
  const columnWidth = (WIDTH - 20) / use.length;
  const y = mw => HEIGHT - 30 - (mw / HIGHEST_MW) * (HEIGHT - 50);
  const column = (mw, i) => {
    const x = 10 + i * columnWidth + 4;
    const width = columnWidth - 8;
    const isToday = i === BASELINE_DAYS;
    const bar = `<rect x="${x}" y="${y(mw)}" width="${width}" height="${y(0) - y(mw)}" rx="3" fill="${isToday ? '#1763c6' : '#b9cbdd'}"/>`;
    if (isToday || mw === NORMAL_MW) return bar;
    return `${bar}<rect x="${x}" y="${y(mw)}" width="${width}" height="${y(NORMAL_MW) - y(mw)}" fill="#e0813a"/>`;
  };
  return [
    `<svg class="c" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Power used at 7 pm on ten normal days and on the event day">`,
    ...use.map(column),
    `<line x1="10" x2="${WIDTH - 4}" y1="${y(baseline)}" y2="${y(baseline)}" stroke="#c8321f" stroke-width="3" stroke-dasharray="7 5"/>`,
    `<text x="${WIDTH - 4}" y="${y(baseline) - 10}" text-anchor="end" style="font-weight:700;fill:#c8321f">Baseline, ${baseline} MW</text>`,
    `<text x="${10 + 5 * columnWidth}" y="${HEIGHT - 8}" text-anchor="middle">Ten normal days, 7 pm</text>`,
    `<text x="${10 + 10.5 * columnWidth}" y="${HEIGHT - 8}" text-anchor="middle" style="font-weight:700">Today</text>`,
    '</svg>',
  ].join('');
}

$('drop').oninput = draw;
$('burn').oninput = draw;
draw();
