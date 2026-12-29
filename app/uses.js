// "Who makes money with it": one card per kind of person, each with a deal to try.
import { SIMPLE } from '../src/scenarios.js';
import { $ } from './page.js';

// Each entry: title, why, which simple deal to load, and the card's color.
const USES = [
  [
    'Freelancers and contractors',
    'The client’s money is in before you start, and each approved step pays you the same minute. You can say yes to people you’ve never met.',
    0,
    '#ffe552',
  ],
  [
    'Bands and creators',
    'Every sale splits itself the moment it lands. You spend the time making the next thing instead of doing the sums.',
    2,
    '#bdebd6',
  ],
  [
    'Coaches and consultants',
    'The whole retainer is locked in up front, and you collect your share every month. No invoices and no gaps between them.',
    4,
    '#a9dcff',
  ],
  [
    'People who sell things',
    'The buyer’s money is locked before you hand over the keys, so you can take the best offer and not only the safest one.',
    1,
    '#ffc08f',
  ],
  [
    'Co-founders',
    'Shares are earned by staying. If someone leaves in month eight, what they didn’t earn comes back to the company.',
    3,
    '#d9c8ff',
  ],
  [
    'The one who’s paying',
    'If the work never shows up, you take your money back on the date you set. That’s easier to agree to than a deposit.',
    0,
    '#e8eef6',
  ],
];

export function startUses(loadDeal) {
  $('uses').innerHTML = USES.map(
    ([title, why, deal, color]) =>
      `<article style="--b:${color}"><h3>${title}</h3><p>${why}</p><button data-use="${deal}">Try this deal</button></article>`,
  ).join('');
  $('uses').onclick = event => {
    const button = event.target.closest('[data-use]');
    if (!button) return;
    loadDeal(SIMPLE[button.dataset.use][1]);
    $('write').scrollIntoView();
  };
}
