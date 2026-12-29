// The AI half of aiAI. A language model turns everyday words into exact sentences, and that's all it's allowed to do.
// It never writes Solidity and never decides what is valid: src/parse.js reads its sentences and can refuse them.
import { ENERGY, SYSTEM } from '../src/prompt.js';
import { parse } from '../src/parse.js';
import { invented, strangers, swapped } from '../src/guard.js';

const NO_THINKING = { chat_template_kwargs: { enable_thinking: false } };
const LOW_EFFORT = { reasoning_effort: 'low' };

// Open models that run on Cloudflare's free allowance. Gemma did best on evals/cases.jsonl in December 2026.
// If it's busy or retired, the next one answers.
const NOW = [
  { id: '@cf/google/gemma-4-26b-a4b-it', name: 'Gemma 4 26B', options: NO_THINKING },
  { id: '@cf/openai/gpt-oss-20b', name: 'gpt-oss 20B', options: LOW_EFFORT },
];
// The oldest chat model still running there, from December 2023.
const IN_2023 = [{ id: '@cf/mistral/mistral-7b-instruct-v0.2-lora', name: 'Mistral 7B Instruct v0.2', options: {} }];

const TIMEOUT = 20000;
const MOST_LETTERS = { message: 600, deal: 2000, asked: 300, turn: 300 };
const TURNS_REMEMBERED = 6;
const MOST_BYTES = 20_000;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'x-content-type-options': 'nosniff',
    },
  });
const clip = (value, length) => String(value ?? '').slice(0, length);

// Cloudflare's models answer in a few different shapes.
function textOf(result) {
  if (typeof result === 'string') return result;
  const chat = result?.choices?.[0]?.message?.content;
  if (chat != null) return chat;
  return typeof result?.response === 'object' ? JSON.stringify(result.response) : (result?.response ?? '');
}

export function readAnswer(raw) {
  const all = String(raw);
  const last = all.lastIndexOf('{"deal"');
  const start = last >= 0 ? last : all.indexOf('{');
  try {
    const answer = JSON.parse(all.slice(start, all.lastIndexOf('}') + 1));
    const deal = clip(answer.deal, MOST_LETTERS.deal).replace(/\b(Refund|pays) I\b/g, '$1 me');
    return { deal, reply: clip(answer.reply, 600) };
  } catch {
    return null;
  }
}

async function ask(env, model, system, user) {
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT));
  const run = env.AI.run(model.id, { messages, temperature: 0, max_tokens: 900, ...model.options });
  return textOf(await Promise.race([run, timeout]));
}

const refusals = deal =>
  parse(deal)
    .issues.filter(issue => issue.level === 'error')
    .map(issue => issue.text);
const madeUp = (deal, heard) => [
  ...invented(deal, heard).map(String),
  ...strangers(deal, heard),
  ...(swapped(deal, heard) ? ['yourself, as "me" or "I"'] : []),
];

// If the checker refuses a deal, or it holds something the person never said, the model gets one chance to fix it.
async function repair(answer, heard, user, askAgain) {
  if (!answer?.deal) return answer;
  const refused = refusals(answer.deal);
  const odd = madeUp(answer.deal, heard);
  if (!refused.length && !odd.length) return answer;

  const complaint = [
    user,
    '',
    `You answered: ${JSON.stringify(answer)}`,
    refused.length && `The checker refused it: ${refused.slice(0, 3).join(' ')} Use the exact wording of the forms.`,
    odd.length && `They never said ${odd.join(', ')}.`,
    'If you worked a number out from theirs, such as hours into minutes or half of a total, keep it. If it came from an example, use what they actually said, or leave that sentence out. Answer again with the same kind of JSON.',
  ];
  const second = readAnswer(await askAgain(complaint.filter(line => line === '' || line).join('\n')).catch(() => ''));
  const better =
    second?.deal && refusals(second.deal).length <= refused.length && madeUp(second.deal, heard).length <= odd.length;
  return better ? second : answer;
}

function conversation({ message, deal, asked, history }) {
  const turns = (Array.isArray(history) ? history : [])
    .slice(-TURNS_REMEMBERED)
    .filter(turn => turn && turn.text !== message)
    .map(turn => `${turn.who === 'you' ? 'You' : 'They'}: ${clip(turn.text, MOST_LETTERS.turn)}`)
    .join('\n');
  const parts = [
    turns && `Earlier in this chat:\n${turns}`,
    deal && `The current deal: "${clip(deal, MOST_LETTERS.deal)}"`,
    asked && `You just asked: "${clip(asked, MOST_LETTERS.asked)}"`,
    `They say: "${message}"`,
  ];
  return { user: parts.filter(Boolean).join('\n'), heard: [message, deal, asked, turns].filter(Boolean).join(' ') };
}

export async function chat(request, env) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  // Browsers always send an origin with a POST, so this turns away other sites and most scripts.
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({ error: 'Not from here' }, 403);

  const text = await request.text();
  if (text.length > MOST_BYTES) return json({ error: 'Too long' }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: 'Bad JSON' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ error: 'Bad JSON' }, 400);
  const message = clip(body.message, MOST_LETTERS.message).trim();
  if (!message) return json({ error: 'Empty message' }, 400);
  if (env.CHAT_LIMIT) {
    const visitor = request.headers.get('cf-connecting-ip') || 'anyone';
    const { success } = await env.CHAT_LIMIT.limit({ key: visitor });
    if (!success) return json({ error: 'Slow down a little. Try again in a minute.' }, 429);
  }

  const old = body.version === '2023';
  const energy = body.about === 'energy';
  const system = energy ? ENERGY : SYSTEM;
  const { user, heard } = conversation({ ...body, message });
  for (const model of old ? IN_2023 : NOW) {
    try {
      const raw = await ask(env, model, system, user);
      let answer = readAnswer(raw);
      if (old)
        answer ??= { deal: '', reply: clip(raw, 400) }; // no second chance, and its mistakes are shown as they are
      else if (!energy) answer = await repair(answer, heard, user, text => ask(env, model, system, text));
      if (answer?.deal || answer?.reply) return json({ ...answer, model: model.name });
    } catch (error) {
      console.log(model.id, String(error).slice(0, 200));
    }
  }
  return json({ error: 'The AI is busy or has used up today’s free allowance.' }, 503);
}
