// The site is static files. The one exception is the chatbot.
import { chat } from './chat.js';
export default {
  fetch: (request, env) =>
    new URL(request.url).pathname === '/api/aiai' ? chat(request, env) : env.ASSETS.fetch(request),
};
