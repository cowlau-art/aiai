// What the scripts on the energy page share: finding elements, writing amounts, coloring code, and the market data.
import { load } from './year.js';

export const $ = id => document.getElementById(id);

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escape = text => String(text).replace(/[&<>"]/g, character => ENTITIES[character]);

// Each slider sits in a label with an <output> that shows its value.
export const setOutput = (id, text) => {
  $(id).closest('label').querySelector('output').value = text;
};
export const choice = name => document.querySelector(`[name=${name}]:checked`).value;
export const onChoice = (name, run) => {
  for (const input of document.getElementsByName(name)) input.onchange = run;
};
export const markPressed = (group, pressed) => {
  for (const button of group.children) button.setAttribute('aria-pressed', button === pressed);
};
export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion:reduce)').matches;

// ---- amounts. The contracts count in millionths of a dollar.
export const DOLLAR = 1_000_000n;
export const microdollars = dollars => BigInt(Math.round(dollars * 1e6));
export const absolute = amount => (amount < 0n ? -amount : amount);
const signed = (number, text) => (number < 0 ? '−$' : '$') + text;
export const usd = (dollars, digits = 0) =>
  signed(
    dollars,
    Math.abs(dollars).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  );
export const cash = (amount, digits) => usd(Number(amount) / 1e6, digits);
export const shortUsd = dollars => {
  const size = Math.abs(dollars);
  return signed(dollars, size >= 1e6 ? (size / 1e6).toFixed(1) + 'M' : Math.round(size / 1e3) + 'K');
};
export const percent = share => Math.round(share * 100) + '%';

// ---- Solidity on the page
const SOLIDITY = new RegExp(
  [
    '(\\/\\/[^\\n]*)',
    '(&quot;.*?&quot;)',
    '\\b(contract|abstract|interface|struct|enum|modifier|mapping|function|constructor|event|external|public|private|internal|view|pure|constant|immutable|indexed|returns|return|require|emit|if|else|for|try|catch|continue|storage|memory|import|is)\\b',
    '\\b(address|uint256|int256|bool|bytes)\\b',
  ].join('|'),
  'g',
);
export const highlight = code =>
  escape(code).replace(SOLIDITY, (match, comment, string, keyword) => {
    const kind = comment ? 'c' : string ? 'q' : keyword ? 'w' : 't';
    return `<span class="${kind}">${match}</span>`;
  });
// Remix opens whatever is after "code=", in base64. btoa() only takes Latin letters, so the text goes in as UTF-8 bytes.
export const remixUrl = code => {
  const bytes = new TextEncoder().encode(code);
  const base64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  return `https://remix.ethereum.org/#code=${base64.replace(/=+$/, '')}&lang=en`;
};

export const data = load(await (await fetch(new URL('caiso.json', import.meta.url))).json());
