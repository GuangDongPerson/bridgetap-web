import {decodeReplay} from '../replay.js';
import {createReplayStore} from '../replay-store.js';
import {requestLocale, serverT} from '../server-i18n.js';

const origin = 'https://bridgetap.bond';
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const escapes = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
const escape = text => text.replace(/[&<>"']/g, char => escapes[char]);

export async function handleReplayPreview(request, options = {}) {
  const locale = requestLocale(request);
  const id = new URL(request.url).searchParams.get('id');
  if (typeof id !== 'string' || !idPattern.test(id)) return new Response(null, {status: 404});
  const env = options.env ?? globalThis.process?.env ?? {};
  const store = options.store !== undefined ? options.store : createReplayStore(env);
  if (!store) return new Response(null, {status: 503});

  try {
    const bytes = await store.get(id);
    if (!bytes) return new Response(null, {status: 404});
    const {summary, frames} = await decodeReplay(bytes);
    const duration = summary.time ?? (frames.length - 1) / 20;
    const outcomeKey = summary.status === 'SUCCESS' ? 'previewPage.outcome.success'
      : summary.status === 'FAILED' ? 'previewPage.outcome.failed' : 'previewPage.outcome.replay';
    const outcome = serverT(locale, outcomeKey);
    const jumps = summary.jumps === undefined ? null : serverT(locale,
      summary.jumps === 1 ? 'bridge.jump.one' : 'bridge.jump.other', {count: summary.jumps});
    const axis = ['X', 'Z'].includes(summary.axis) ? serverT(locale, 'previewPage.axis', {axis: summary.axis}) : null;
    const title = outcome + ' · ' + serverT(locale, 'unit.seconds', {value: duration.toFixed(2)});
    const description = [jumps, axis, serverT(locale, 'previewPage.description')].filter(Boolean).join(' · ');
    const url = origin + '/replay/' + id;
    const imageAlt = serverT(locale, 'meta.ogImageAlt');
    const componentEmbed = JSON.stringify({component: {
      type: 17,
      accent_color: 0x70e8da,
      components: [
        {type: 10, content: serverT(locale, 'previewPage.componentHeading', {title, description})},
        {type: 12, items: [{media: {url: origin + '/bridge.jpg'}, description: imageAlt}]},
        {type: 1, components: [{type: 2, style: 5, label: serverT(locale, 'previewPage.openPlayer'), url}]}
      ]
    }});
    const tags = {
      'og:type':'website',
      'og:site_name':'BridgeTap',
      'og:title':title,
      'og:description':description,
      'og:url':url,
      'og:image':origin + '/bridge.jpg',
      'og:image:alt':imageAlt
    };
    const meta = Object.entries(tags).map(([property,value]) =>
      '<meta property="' + property + '" content="' + escape(value) + '">').join('\n');
    return new Response(`<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><title>${escape(title)} | BridgeTap</title>
${meta}
<script id="discord:component-embed" type="application/json">${componentEmbed}</script>
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#70e8da">
</head><body><a href="${escape(url)}">${escape(serverT(locale, 'previewPage.watchReplay'))}</a></body></html>`, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=300',
        'content-language': locale,
        vary: 'Accept-Language',
      },
    });
  } catch (error) {
    console.error('Replay preview:', error?.name ?? 'Error');
    return new Response(null, {status: 502});
  }
}

export default {
  fetch(request) {
    return handleReplayPreview(request);
  },
};
