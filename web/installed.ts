import { headers, invocation } from './forge.ts';

export default {
  async fetch(request: Request) {
    const result = await invocation(request);
    return result instanceof Response ? result : new Response(null, { status: 200, headers });
  },
};
