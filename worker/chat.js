// The AI half of aiAI. A language model turns everyday words into one strict sentence, and that's all it's allowed to do.
// It never writes Solidity and never decides what is valid: src/parse.js reads its sentence and can refuse it.
import { ENERGY, SYSTEM } from '../src/prompt.js';
import { parse } from '../src/parse.js';
import { invented, strangers, swapped } from '../src/guard.js';
const MODELS = ['@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.1-8b-instruct-fp8-fast'];

const text = r =>
  typeof r === 'string'
    ? r
    : (r?.choices?.[0]?.message?.content ??
      (typeof r?.response === 'object' ? JSON.stringify(r.response) : r?.response) ??
      '');
export function readAnswer(raw) {
  const s = String(raw),
    a = s.lastIndexOf('{"deal"') >= 0 ? s.lastIndexOf('{"deal"') : s.indexOf('{'),
    b = s.lastIndexOf('}');
  try {
    const o = JSON.parse(s.slice(a, b + 1));
    return {
      deal: String(o.deal || '')
        .replace(/\b(Refund|pays) I\b/g, '$1 me')
        .slice(0, 2000),
      reply: String(o.reply || '').slice(0, 600),
    };
  } catch {
    return null;
  }
}
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
const slow = ms => new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms));

export async function chat(request, env) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: 'Not from here' }, 403);
  let b;
  try {
    b = await request.json();
  } catch {
    return json({ error: 'Bad JSON' }, 400);
  }
  const message = String(b.message || '')
    .trim()
    .slice(0, 600);
  if (!message) return json({ error: 'Empty message' }, 400);
  if (env.CHAT_LIMIT) {
    const { success } = await env.CHAT_LIMIT.limit({ key: request.headers.get('cf-connecting-ip') || 'anyone' });
    if (!success) return json({ error: 'Slow down a little. Try again in a minute.' }, 429);
  }
  const messages = [{ role: 'system', content: b.about === 'energy' ? ENERGY : SYSTEM }];
  const talk = Array.isArray(b.history)
    ? b.history
        .slice(-6)
        .filter(t => t && t.text !== b.message)
        .map(t => `${t.who === 'you' ? 'You' : 'They'}: ${String(t.text).slice(0, 300)}`)
        .join('\n')
    : '';
  const about = [
    talk && `Earlier in this chat:\n${talk}`,
    b.deal && `The current deal: "${String(b.deal).slice(0, 2000)}"`,
    b.asked && `You just asked: "${String(b.asked).slice(0, 300)}"`,
  ]
    .filter(Boolean)
    .join('\n');
  messages.push({ role: 'user', content: (about ? about + '\n' : '') + `They say: "${message}"` });
  // Anything in the deal the person never said goes back once, before they see it.
  const heard = [message, b.deal, b.asked, talk].filter(Boolean).join(' '),
    user = messages[1].content;
  const check = async (out, again) => {
    if (!out?.deal || b.about === 'energy') return out;
    const odd = [
      ...invented(out.deal, heard).map(String),
      ...strangers(out.deal, heard),
      ...(swapped(out.deal, heard) ? ['yourself, as "me" or "I"'] : []),
    ];
    const refused = d =>
        parse(d)
          .issues.filter(i => i.level === 'error')
          .map(i => i.text),
      bad = refused(out.deal);
    if (!odd.length && !bad.length) return out;
    const next = await again(
      `${user}\n\nYou answered: ${JSON.stringify(out)}${bad.length ? `\nThe checker refused it: ${bad.slice(0, 3).join(' ')} Use the exact wording of the forms.` : ''}${odd.length ? `\nThey never said ${odd.join(', ')}.` : ''} If you worked a number out from theirs, such as hours into minutes or half of a total, keep it. If it came from an example, use what they actually said, or leave that sentence out. Answer again with the same kind of JSON.`,
    ).catch(() => null);
    return next?.deal &&
      refused(next.deal).length <= bad.length &&
      invented(next.deal, heard).length + strangers(next.deal, heard).length <= odd.length
      ? next
      : out;
  };
  for (const model of MODELS) {
    try {
      const go = async c =>
        readAnswer(
          text(
            await Promise.race([
              env.AI.run(model, {
                messages: [messages[0], { role: 'user', content: c }],
                temperature: 0,
                max_tokens: 700,
                ...(model.includes('gemma') ? { chat_template_kwargs: { enable_thinking: false } } : {}),
              }),
              slow(14000),
            ]),
          ),
        );
      const out = await check(await go(user), go);
      if (out && (out.deal || out.reply)) return json(out);
    } catch (e) {
      console.log(model, String(e).slice(0, 200));
    }
  }
  return json({ error: 'The AI is busy or has used up today’s free allowance.' }, 503);
}
