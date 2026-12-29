// The Solidity files at the bottom of the page.
import { $, highlight, markPressed, remixUrl } from '../page.js';

const FILES = [
  'PowerAuction',
  'PowerSwap',
  'HourlyCertificates',
  'FlexContract',
  'ChainlinkFeed',
  'PowerIndexFeed',
  'Feed',
  'Base',
];
const sources = {};
async function load(name) {
  sources[name] ??= await (await fetch(new URL(`../contracts/${name}.sol`, import.meta.url))).text();
  return sources[name];
}

async function show(name) {
  markPressed($('ftabs'), $('ftabs').children[FILES.indexOf(name)]);
  const code = await load(name);
  $('sol').innerHTML = highlight(code);
  $('remix').href = remixUrl(await flatten(code));
}

// Remix gets one file, with nothing to import.
async function flatten(code) {
  if (!code.includes('import "./Base.sol";')) return code;
  const withoutHeader = code.replace(/^\/\/ SPDX.*\n|^pragma.*\n|^import.*\n/gm, '');
  return (await load('Base')) + '\n' + withoutHeader;
}

$('ftabs').innerHTML = FILES.map(name => `<button>${name}.sol</button>`).join('');
$('ftabs').onclick = event => {
  const button = event.target.closest('button');
  if (button) show(button.textContent.replace('.sol', ''));
};
show(FILES[0]);
