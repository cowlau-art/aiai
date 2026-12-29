// 2023 and now: chat models, run on Cloudflare because they're too big for a browser. Both get the same instructions
// (src/prompt.js), so the difference you see is the model. worker/chat.js has the server side.
export function create(version) {
  return {
    async say(text, { deal = '', asked = '', history = [] } = {}) {
      const body = JSON.stringify({ version, message: text, deal, asked, history });
      const response = await fetch('/api/aiai', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      const answer = await response.json();
      if (!response.ok) throw new Error(answer.error || 'Something went wrong.');
      return answer;
    },
  };
}
