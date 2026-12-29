// 2022: a model that writes, if you show it examples.
//
// After GPT-3 (2020), you could stop writing patterns and show a model a few examples instead. GPT-3 itself was never
// released, so this uses FLAN-T5, which Google made public in October 2022. It writes a whole sentence in one go.
// It has no idea when it's wrong: it swaps people, drops terms and answers questions with nonsense.
//
// Runs the real model in your browser. Written in 2026 to show the technique. It is not the startup's original code.
import { loadModel } from './library.js';

export const MODEL = 'Xenova/flan-t5-base';
export const MEGABYTES = 275;

export const PROMPT = `Turn the request into a contract sentence.
Request: my client owes me 900 for a logo, when its finished, refund in 20 days
Contract: The client pays me $900 when the logo is finished. Refund the client after 20 days.
Request: zoe is paying max 3 eth when the deck is built, leo checks it
Contract: Zoe pays Max 3 ETH when the deck is built. Leo approves.
Request: i give my trainer 150 every week for 8 weeks
Contract: I pay the trainer $150 every week 8 times.
Request: `;

export function create({ onProgress } = {}) {
  return {
    // Every message starts from nothing. Nobody had taught these models to hold a conversation yet.
    async say(text) {
      const write = await loadModel('text2text-generation', MODEL, onProgress);
      const [{ generated_text: sentence }] = await write(`${PROMPT}${text}\nContract:`, { max_new_tokens: 90 });
      return { deal: sentence.trim(), reply: 'Here’s what I wrote.' };
    },
  };
}
