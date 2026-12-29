// "How much of your year is really clean?" and the bill below it. Both redraw whenever a slider moves.
import { $, choice, data, onChoice, percent, setOutput, shortUsd, usd } from '../page.js';
import { HOURS, MONTHS, MONTH_LENGTHS, capture, local, say, year } from '../year.js';

const FLEX_MW = 20;
const TRIGGER_OFF = 210; // the far end of the "use less" slider
const SLIDERS = ['solar', 'wind', 'battery', 'solarPrice', 'windPrice', 'trigger'];

// The chart has a column for each day and a row for each hour. When the clocks change, one hour is missing and one
// happens twice.
const indexAt = new Map();
for (let i = 0; i < HOURS; i++) {
  const { day, hour } = local(i);
  indexAt.set(day * 24 + hour, i);
}

// From no clean power to fully covered.
const COLORS = [
  [26, 53, 86],
  [63, 127, 134],
  [189, 235, 214],
  [255, 229, 82],
];
function colorFor(share) {
  const position = Math.min(2.999, share * 3);
  const i = Math.floor(position);
  return COLORS[i].map((channel, k) => channel + (COLORS[i + 1][k] - channel) * (position - i));
}

let result;
function draw() {
  const [solar, wind, battery, solarPrice, windPrice, trigger] = SLIDERS.map(id => Number($(id).value));
  const zone = choice('zone');
  const isFlexible = trigger < TRIGGER_OFF;
  result = year(data, {
    solar: solar / 100,
    wind: wind / 100,
    battery,
    solarPrice,
    windPrice,
    zone,
    flexMw: isFlexible ? FLEX_MW : 0,
    trigger: isFlexible ? trigger : Infinity,
  });
  setOutput('solar', solar + '%');
  setOutput('wind', wind + '%');
  setOutput('battery', battery + ' MW');
  setOutput('solarPrice', usd(solarPrice));
  setOutput('windPrice', usd(windPrice));
  setOutput('trigger', isFlexible ? usd(trigger) : 'off');
  $('yearly').textContent = percent(result.yearly);
  $('hourly').textContent = percent(result.hourly);
  drawHeat();
  $('insight').innerHTML = insight();
  const mix = [solar, wind, battery].join();
  for (const button of document.querySelectorAll('[data-mix]'))
    button.setAttribute('aria-pressed', button.dataset.mix === mix);
  $('nums').innerHTML = billNumbers();
  $('bars').innerHTML = billChart();
  $('billnote').innerHTML = billNote({ zone, isFlexible, hasBattery: battery > 0 });
}

function drawHeat() {
  const context = $('heat').getContext('2d');
  const image = context.createImageData(365, 24);
  for (let day = 0; day < 365; day++)
    for (let hour = 0; hour < 24; hour++) {
      const i = indexAt.get(day * 24 + hour);
      const color = colorFor(i === undefined ? 0 : result.clean[i]);
      image.data.set([...color, 255], (hour * 365 + day) * 4);
    }
  context.putImageData(image, 0, 0);
}

function averageCover(isIncluded) {
  const cover = result.clean.filter((_, i) => isIncluded(local(i).hour));
  return percent(cover.reduce((sum, share) => sum + share, 0) / cover.length);
}
function insight() {
  const { yearly, hourly } = result;
  if (yearly < 0.01) return 'You haven’t bought any clean power yet. Move a slider.';
  const night = averageCover(hour => hour < 5);
  const noon = averageCover(hour => hour > 10 && hour < 15);
  const hours = `Between midnight and 5 am you’re ${night} covered. Around noon it’s ${noon}.`;
  return yearly >= 0.995
    ? `You could tell people you’re <b>100% clean</b>, because you bought as much as you used. But ${percent(1 - hourly)} of the power you ran on came when your farms couldn’t cover it. ${hours}`
    : `Your farms make ${percent(yearly)} of what you use, and cover ${percent(hourly)} of it at the moment you use it. ${hours}`;
}

// ---- the bill. `open` is at the market price and `net` is with the contracts.
function billNumbers() {
  const { months, net, open, perMwh, openPerMwh } = result;
  const swing = key => {
    const bills = months.map(month => month[key]);
    return shortUsd(Math.max(...bills) - Math.min(...bills));
  };
  return [
    `<p><b>${usd(perMwh, 2)}</b>per MWh with your contracts. Without them, ${usd(openPerMwh, 2)}.</p>`,
    `<p><b>${swing('net')}</b>between your cheapest and dearest month. Without them, ${swing('open')}.</p>`,
    `<p><b>${shortUsd(net)}</b>for the year. Without them, ${shortUsd(open)}.</p>`,
  ].join('');
}

function billChart() {
  const WIDTH = 720;
  const HEIGHT = 230;
  const { months } = result;
  const top = Math.max(1, ...months.flatMap(({ open, net }) => [open, net]));
  const bottom = Math.min(0, ...months.map(({ net }) => net)); // a good month can end below zero
  const y = value => 14 + ((top - value) / (top - bottom)) * (HEIGHT - 44);
  const bar = (x, value, color) =>
    `<rect x="${x}" y="${Math.min(y(value), y(0))}" width="22" height="${Math.max(1, Math.abs(y(value) - y(0)))}" rx="3" fill="${color}"/>`;
  const month = ({ open, net }, i) => {
    const x = (i * WIDTH) / 12;
    return `<g><title>${MONTHS[i]}: ${shortUsd(open)} at the market price, ${shortUsd(net)} with contracts</title>${bar(x + 6, open, '#b89c12')}${bar(x + 31, net, '#0d2440')}<text x="${x + 30}" y="${HEIGHT - 6}" text-anchor="middle">${MONTHS[i]}</text></g>`;
  };
  return `<svg class="c" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Monthly power bill, with and without contracts">${months.map(month).join('')}</svg>`;
}

function billNote({ zone, isFlexible, hasBattery }) {
  const solarEarned = usd(capture(data.price.SP15, data.solarSP15), 2);
  const windEarned = usd(capture(data.price[zone], data['wind' + zone]), 2);
  const flexing = isFlexible
    ? ` Dropping ${FLEX_MW} MW whenever the price passed your limit took ${result.flexHours} hours and saved ${shortUsd(result.saved)}. Prices are set the day before, so you’d know which hours in advance.`
    : ` Drag “Use less” down to have the data center drop ${FLEX_MW} MW in expensive hours.`;
  return `<b>Why fixed prices matter.</b> The average price was ${usd(result.openPerMwh, 2)}, but solar power sold for only ${solarEarned} on average. Everyone’s solar shows up at noon, when it’s worth the least. Wind sold for ${windEarned}. Sign above those numbers and the contract costs you money over the year. What you get back is a steadier bill.${flexing}${hasBattery ? ' The battery’s own cost isn’t included.' : ''}`;
}

$('mon').style.gridTemplateColumns = MONTH_LENGTHS.map(days => days + 'fr').join(' ');
$('mon').innerHTML = MONTHS.map(month => `<span>${month}</span>`).join('');
for (const id of SLIDERS) $(id).oninput = draw;
onChoice('zone', draw);
for (const button of document.querySelectorAll('[data-mix]'))
  button.onclick = () => {
    [$('solar').value, $('wind').value, $('battery').value] = button.dataset.mix.split(',');
    draw();
  };
$('heat').onpointermove = event => {
  const box = event.target.getBoundingClientRect();
  const cell = (offset, size, count) => Math.min(count - 1, Math.max(0, Math.floor((offset / size) * count)));
  const day = cell(event.clientX - box.left, box.width, 365);
  const hour = cell(event.clientY - box.top, box.height, 24);
  const i = indexAt.get(day * 24 + hour);
  if (i === undefined) return;
  $('tip').value =
    `${local(i).label}, ${say(hour)}: ${percent(result.clean[i])} covered, ${usd(data.price.SP15[i], 2)}`;
};
draw();
