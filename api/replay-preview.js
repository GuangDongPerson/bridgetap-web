import {get} from '@vercel/blob';
import {decodeReplay} from '../replay.js';
import {requestLocale, serverT} from '../server-i18n.js';

const origin = 'https://bridgetap.vercel.app';
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const escapes = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
const escape = text => text.replace(/[&<>"']/g, char => escapes[char]);

export default async function handler(req, res) {
  const locale = requestLocale(req);
  const {id} = req.query;
  if (typeof id !== 'string' || !idPattern.test(id)) return res.status(404).end();
  if (!process.env.BLOB_READ_WRITE_TOKEN) return res.status(503).end();

  try {
    const blob = await get('replays/' + id, {access:'private'});
    if (!blob || blob.statusCode !== 200) return res.status(404).end();
    const {summary, frames} = await decodeReplay(new Uint8Array(await new Response(blob.stream).arrayBuffer()));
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
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Cache-Control','public, max-age=300');
    res.setHeader('Content-Language', locale);
    res.setHeader('Vary', 'Accept-Language');
    return res.status(200).send(`<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><title>${escape(title)} | BridgeTap</title>
${meta}
<script id="discord:component-embed" type="application/json">${componentEmbed}</script>
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#70e8da">
</head><body><a href="${escape(url)}">${escape(serverT(locale, 'previewPage.watchReplay'))}</a></body></html>`);
  } catch (error) {
    console.error('Replay preview:', error.name);
    return res.status(502).end();
  }
}
