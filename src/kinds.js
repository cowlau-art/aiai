// The nine kinds of contract beyond simple payments. Each file in kinds/ holds one: the sentences it's written in, the
// Solidity they turn into, the same rules in JavaScript, and the term sheet. test/kinds.test.js plays them side by side.
import { club } from './kinds/club.js';
import { coin } from './kinds/coin.js';
import { cover } from './kinds/cover.js';
import { delivery } from './kinds/delivery.js';
import { loan } from './kinds/loan.js';
import { pool } from './kinds/pool.js';
import { priced } from './kinds/priced.js';
import { tickets } from './kinds/tickets.js';
import { wallet } from './kinds/wallet.js';

const LIST = [cover, delivery, priced, loan, pool, tickets, coin, club, wallet];
export const KINDS = Object.fromEntries(LIST.map(kind => [kind.id, kind]));

// The kind a deal belongs to, if any of its sentences is that kind's opening one.
export function kindOf(text) {
  const sentences = text.split(/[.;\n](?=\s|$)/).map(sentence => sentence.trim());
  return LIST.find(kind => {
    const opening = new RegExp(`^${kind.says.who.re}$`);
    return sentences.some(sentence => opening.test(sentence));
  });
}
