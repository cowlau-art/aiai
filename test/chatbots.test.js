import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, create } from '../chatbots/2019.js';
import { VERSIONS } from '../chatbots/index.js';
import { SCORES } from '../chatbots/scores.js';
import { build } from '../src/index.js';
import { chat } from '../worker/chat.js';

const talk = async (...messages) => {
  const bot = create();
  let answer;
  for (const message of messages) answer = await bot.say(message);
  return answer;
};

test('the 2019 bot fills in its form one question at a time', async () => {
  const deals = [
    ['pay ana 500 when the logo is done', '45'],
    ['pay my coach 300 every month', '6'],
    ['vest 48000 to dev over 4 years'],
    ['split sales 70 to me and 30 to dev'],
  ];
  for (const messages of deals) {
    const { deal } = await talk(...messages);
    assert.ok(build(deal).ok, `${messages[0]} -> ${deal}`);
  }
});
test('the 2019 bot repeats its question when the answer makes no sense', async () => {
  const { deal, reply } = await talk('pay ana 500 when the logo is done', 'whenever');
  assert.equal(deal, '');
  assert.match(reply, /didn’t get that.*how many days/);
});
test('the 2019 bot gives up on words it has never seen', async () => {
  assert.equal(classify('zebra quantum').intent, 'unknown');
  assert.match((await talk('zebra quantum')).reply, /didn’t get that/);
});
test('every version has a score, and only the first one works without a download or a server', () => {
  for (const { id } of VERSIONS) assert.equal(typeof SCORES[id].right, 'number');
  assert.deepEqual(
    VERSIONS.filter(v => v.megabytes).map(v => v.id),
    ['2020', '2022'],
  );
});
test('2023 runs the old model and gets no second chance', async () => {
  const used = [];
  const run = async model => {
    used.push(model);
    return { response: '{"deal":"I pay Ana 500 euros sometime.","reply":"ok"}' };
  };
  const ask = version =>
    chat(
      new Request('https://x.test/api/aiai', {
        method: 'POST',
        headers: { origin: 'https://x.test' },
        body: JSON.stringify({ message: 'pay ana 500', version }),
      }),
      { AI: { run } },
    );
  await ask('2023');
  assert.equal(used.length, 1);
  assert.match(used[0], /mistral-7b/);
  await ask('now');
  assert.equal(used.length, 3);
  assert.doesNotMatch(used[1], /mistral-7b/);
});
