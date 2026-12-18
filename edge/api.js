import {handleReplayPreview} from '../api/replay-preview.js';
import {handleReplay} from '../publish.js';

export default {
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/api/replay') return handleReplay(request);
    if (pathname === '/api/replay-preview') return handleReplayPreview(request);
    return new Response(null, {status: 404});
  },
};
