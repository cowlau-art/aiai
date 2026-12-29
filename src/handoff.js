// Lets people use their own ChatGPT or Claude, free accounts included. It opens a new chat there with the instructions filled
// in, and they paste the answer back. This site never sees their account, and nobody here pays for it.
const SITES = { chatgpt: ['ChatGPT', 'https://chatgpt.com/?q='], claude: ['Claude', 'https://claude.ai/new?q='] };
export function handoff(system, { message = '', deal = '' } = {}) {
  const rules = system
    .slice(0, system.lastIndexOf('Answer with one JSON object'))
    .replace(/leave deal empty/g, 'don’t write a deal')
    .trim();
  return `${rules}

HOW TO ANSWER
- If anything you need is missing, ask me one short question at a time. Don't guess.
- When the deal is ready, put only its sentences in a code block, in the exact wording above, with nothing else in the block. I'll paste it into aiAI, which checks it and writes the contract. Don't write any Solidity yourself.
- If I paste back a complaint from the checker, fix the sentences and give me the whole deal again.
${deal ? `\nThe deal so far: ${deal}\n` : ''}
${message ? `Here's what I want: ${message}` : 'Start by asking me what deal I want to make.'}`;
}
// Takes the deal out of whatever they copied: a code block, a quote, or the plain sentences.
export function unwrap(text) {
  const t = String(text),
    block = /```[a-z]*\n?([\s\S]*?)```/i.exec(t);
  let s = (block ? block[1] : t).trim();
  const j = /"deal"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s);
  if (j) s = JSON.parse(`"${j[1]}"`);
  return s
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^(?:the )?deal:\s*/i, '')
    .replace(/^["“]|["”]$/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();
}
export function setup({ box, system, state, onOpen }) {
  box.innerHTML = `<span>Rather use your own AI?</span>${Object.entries(SITES)
    .map(([k, [n]]) => `<a data-own="${k}" target="_blank" rel="noopener" href="${SITES[k][1]}">${n} ↗</a>`)
    .join('')}<button type="button" data-own="copy">Copy the prompt</button>`;
  box.onclick = e => {
    const b = e.target.closest('[data-own]');
    if (!b) return;
    const k = b.dataset.own,
      text = handoff(system, state());
    let copied = Promise.resolve(false);
    try {
      copied = navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
    } catch {
      /* not allowed here */
    }
    if (k !== 'copy') b.href = SITES[k][1] + encodeURIComponent(text); // the click then opens it
    copied.then(ok => onOpen(k === 'copy' ? null : SITES[k][0], ok));
  };
}
