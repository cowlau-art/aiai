// The version switch above the chat box, and the side-by-side comparison under it.
import { VERSIONS } from './index.js';

const escape = text =>
  String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const label = version => (version.id === 'now' ? 'Now' : version.id);
const megabytes = bytes => Math.round(bytes / 1e6);

export function setupSwitch({ bar, about, compare, scores, lastMessage, check, onChange }) {
  let current = VERSIONS.at(-1);
  let bot = current.create();

  const describe = () => {
    const size = current.megabytes
      ? ` The first message downloads the model (${current.megabytes} MB) to your browser.`
      : '';
    const { right, note } = scores[current.id];
    about.innerHTML = `<b>${escape(current.name)}.</b> ${escape(current.how)} <span>${escape(current.limit)}</span>
      <small>${escape(current.model)}.${size} From a single message, it got ${right} of ${scores.of} test requests right. ${note} <a href="${current.code}">See its code</a></small>`;
  };

  bar.innerHTML = VERSIONS.map(
    version =>
      `<label><input type="radio" name="version" value="${version.id}"${version === current ? ' checked' : ''}><span>${label(version)}</span></label>`,
  ).join('');
  bar.onchange = event => {
    current = VERSIONS.find(version => version.id === event.target.value);
    bot = current.create();
    describe();
    onChange(current);
  };
  describe();

  // Runs one message through every version, each starting fresh.
  async function runAll(button, table) {
    const message = lastMessage();
    const heavy = VERSIONS.reduce((sum, version) => sum + (version.megabytes || 0), 0);
    if (!table.dataset.agreed) {
      table.dataset.agreed = 'yes';
      table.innerHTML = `<p>This downloads two small AI models to your browser, ${heavy} MB in total. Press again to go ahead.</p>`;
      button.textContent = `Download ${heavy} MB and compare`;
      return;
    }
    button.disabled = true;
    table.innerHTML = `<p>You said: “${escape(message)}”</p><dl>${VERSIONS.map(version => `<dt>${label(version)}</dt><dd data-id="${version.id}">Waiting…</dd>`).join('')}</dl>`;
    for (const version of VERSIONS) {
      const cell = table.querySelector(`[data-id="${version.id}"]`);
      cell.textContent = 'Thinking…';
      try {
        const onProgress = (done, all) =>
          (cell.textContent = `Downloading: ${megabytes(done)} of ${megabytes(all)} MB`);
        const answer = await version.create({ onProgress }).say(message);
        const verdict = answer.deal ? check(answer.deal, message) : null;
        cell.innerHTML = `${escape(answer.deal || answer.reply || 'No answer')}${verdict ? `<small class="${verdict.ok ? 'yes' : 'no'}">${escape(verdict.text)}</small>` : ''}`;
      } catch (error) {
        cell.textContent = `It couldn’t answer: ${error.message}`;
      }
    }
    button.textContent = 'Compare again';
    button.disabled = false;
  }
  const [button, table] = [compare.querySelector('button'), compare.querySelector('div')];
  button.onclick = () => runAll(button, table);

  return {
    get version() {
      return current;
    },
    restart(onProgress) {
      bot = current.create({ onProgress });
    },
    say: (text, context) => bot.say(text, context),
  };
}
