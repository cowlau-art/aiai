// The Solidity on the page: coloring, copying, downloading, and jumping to one function.
import { $, escapeHtml } from './page.js';

const TOKENS =
  /(\/\/[^\n]*)|(&quot;.*?&quot;)|\b(contract|interface|function|constructor|event|receive|external|public|private|view|pure|payable|constant|immutable|indexed|returns|return|require|emit|if|for|revert|memory)\b|\b(address|uint256|bool|string|bytes)\b/g;
const color = (token, comment, string, keyword) => {
  const kind = comment ? 'c' : string ? 'q' : keyword ? 'w' : 't';
  return `<span class="${kind}">${token}</span>`;
};
// Remix opens a contract from a base64 link. This turns UTF-8 text into the bytes btoa() needs.
const base64 = text => btoa(unescape(encodeURIComponent(text))).replace(/=+$/, '');

let source = '';

export function drawCode(solidity) {
  source = solidity;
  $('sol').innerHTML = escapeHtml(solidity)
    .replace(TOKENS, color)
    .split('\n')
    .map(line => `<span class="ln">${line || ' '}</span>`)
    .join('');
  $('remix').href = `https://remix.ethereum.org/#code=${base64(solidity)}&lang=en`;
}

// Scrolls to a function and highlights it, with the comment above it.
export function showFunction(name) {
  const text = source.split('\n');
  const lines = $('sol').children;
  for (const line of lines) line.classList.remove('hit');
  let first = text.findIndex(line => line.startsWith(`    function ${name}(`) && line.endsWith('{'));
  if (first < 0) return;
  const last = text.indexOf('    }', first);
  while (/^ {4}\/\//.test(text[first - 1])) first--;
  for (let i = first; i <= last; i++) lines[i].classList.add('hit');
  document.querySelector('.code').scrollIntoView();
  const box = $('sol').parentElement;
  box.scrollTop = lines[first].offsetTop - lines[0].offsetTop - 20;
  box.focus({ preventScroll: true });
}

async function copy() {
  try {
    await navigator.clipboard.writeText(source);
    $('copy').textContent = 'Copied';
  } catch {
    $('copy').textContent = 'Select the text to copy';
  }
  setTimeout(() => ($('copy').textContent = 'Copy'), 1600);
}

function download() {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([source]));
  link.download = /^contract (\w+)/m.exec(source)[1] + '.sol';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function startCode() {
  $('copy').onclick = copy;
  $('save').onclick = download;
}
