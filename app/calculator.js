// "What you keep": what a freelancer loses to platform fees in a year.
import { $ } from './page.js';

const PLATFORMS = {
  fiverr: { name: 'Fiverr', fee: job => job * 0.2 },
  upwork: { name: 'Upwork', fee: job => job * 0.15 },
  escrow: { name: 'Escrow.com', fee: job => Math.max(50, job * 0.026) },
};
const dollars = n => '$' + Math.round(n).toLocaleString('en-US');

function draw() {
  const job = Number($('c1').value);
  const jobsAMonth = Number($('c2').value);
  const { name, fee } = PLATFORMS[document.querySelector('[name=f]:checked').value];
  const earned = job * jobsAMonth * 12;
  const lost = fee(job) * jobsAMonth * 12;
  $('o1').textContent = dollars(job);
  $('o2').textContent = jobsAMonth;
  $('keep').textContent = dollars(lost);
  $('cmp').innerHTML = `
    <div>${name} takes ${dollars(lost)} of your ${dollars(earned)}<span style="--w:${(lost / earned) * 100}%"></span></div>
    <div>aiAI takes $0<span style="--w:0%"></span></div>`;
}

export function startCalculator() {
  $('c1').oninput = draw;
  $('c2').oninput = draw;
  for (const choice of document.querySelectorAll('[name=f]')) choice.onchange = draw;
  draw();
}
