import {handleReplayPreview} from '../api/replay-preview.js';
import {handleReplay} from '../publish.js';

const replayPath = /^\/replay\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    if (pathname === '/api/replay') return handleReplay(request);
    if (pathname === '/api/replay-preview') return handleReplayPreview(request);

    if (pathname === '/replay' || pathname === '/replay/') {
      return Response.redirect(new URL('/', url).toString(), 302);
    }

    const replay = pathname.match(replayPath);
    if (replay) {
      const id = replay[1];
      if (/Discordbot/i.test(request.headers.get('user-agent') ?? '')) {
        const preview = new URL('/api/replay-preview', url);
        preview.searchParams.set('id', id);
        return handleReplayPreview(new Request(preview, {
          method: 'GET',
          headers: request.headers,
        }));
      }
      const target = new URL('/', url);
      target.searchParams.set('replay', id);
      return Response.redirect(target.toString(), 302);
    }

    return new Response(null, {status: 404});
  },
};
