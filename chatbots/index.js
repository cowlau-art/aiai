// Every version of the chatbot, oldest first. The app's version switch is built from this list.
import * as rules from './2019.js';
import * as bert from './2020.js';
import * as flan from './2022.js';
import * as cloud from './cloud.js';

const CODE = 'https://github.com/cowlau-art/aiai/blob/main/';

export const VERSIONS = [
  {
    id: '2019',
    name: 'Keywords and forms',
    model: 'No AI model. A word-counting classifier and hand-written patterns',
    how: 'It guesses which of four forms you want, then asks for each blank one at a time.',
    limit: 'Anything you say in a way nobody planned for gets “Sorry, I didn’t get that.”',
    code: CODE + 'chatbots/2019.js',
    create: rules.create,
  },
  {
    id: '2020',
    name: 'It can read',
    model: 'DistilBERT, 65 million parameters',
    how: 'A small language model reads your message and points at the answers: who, how much, when.',
    limit: 'It can only copy words you typed. It can’t write a sentence, and it still only knows its forms.',
    megabytes: bert.MEGABYTES,
    code: CODE + 'chatbots/2020.js',
    create: bert.create,
  },
  {
    id: '2022',
    name: 'It can write',
    model: 'FLAN-T5 base, 250 million parameters',
    how: 'It sees three examples and writes the whole contract sentence itself.',
    limit: 'Mostly it repeats you back or makes something up, and it forgets you after every message.',
    megabytes: flan.MEGABYTES,
    code: CODE + 'chatbots/2022.js',
    create: flan.create,
  },
  {
    id: '2023',
    name: 'It can chat',
    model: 'Mistral 7B Instruct v0.2, 7 billion parameters',
    how: 'A real chat model. It follows instructions, remembers the conversation and handles slang.',
    limit: 'It loses track of long rules and often breaks the exact format the contract needs.',
    code: CODE + 'worker/chat.js',
    create: () => cloud.create('2023'),
  },
  {
    id: 'now',
    name: 'Now',
    model:
      'Gemma 4 26B from Google, free to use under Apache 2.0. It tied for best of the four current open models I tested, and was twice as fast as the other',
    how: 'It knows every kind of contract here. If the checker refuses a sentence, it reads the reason and tries again.',
    limit: 'It can still get a detail wrong, so read the terms before you use them.',
    code: CODE + 'worker/chat.js',
    create: () => cloud.create('now'),
  },
];
