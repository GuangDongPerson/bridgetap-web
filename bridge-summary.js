import {takeoffs} from './comparison.js';
import {t} from './i18n.js';

const color = /§(#[0-9a-f]{6}|[0-9a-fk-or])/gi;
const palette = ['#000','#55f','#5a5','#5aa','#e44','#a0a','#fa0','#aaa',
  '#777','#77f','#5f5','#5ff','#f55','#f5f','#ff5','#fff'];
const plain = text => text.replace(color, '');
const digits = value => String(Math.round(value * 1000) % 1000).padStart(3, '0');

function coloredLine(text) {
  const row = document.createElement('div');
  row.className = 'bridge-row';
  let cursor = 0, tint = '';
  function append(end) {
    if (end === cursor) return;
    const span = document.createElement('span');
    span.textContent = text.slice(cursor, end);
    if (tint) span.style.color = tint;
    row.append(span);
  }
  for (const match of text.matchAll(color)) {
    append(match.index);
    const code = match[1].toLowerCase();
    if (code === 'r') tint = '';
    else if (code[0] === '#') tint = code;
    else if (/^[0-9a-f]$/.test(code)) tint = palette[parseInt(code, 16)];
    cursor = match.index + match[0].length;
  }
  append(text.length);
  return row;
}

export function bridgeSummary(data) {
  const {frames, summary = {}} = data, end = frames.length - 1;
  const first = frames[0], last = frames[end];
  const axis = ['X', 'Z'].includes(summary.axis) ? summary.axis :
    Math.abs(last.x - first.x) > Math.abs(last.z - first.z) ? 'X' : 'Z';
  const jumps = takeoffs(frames);
  const details = summary.details ?? [];
  const saved = details.some(line => /(?:^|:\s*)(?:X\s+)?(?:\.\d{3}|\d{3}\/)/.test(plain(line)));
  let anchor = 0, previous;
  const rows = saved ? details.filter(Boolean).map(text => {
    const label = plain(text).replace(/^[»>\s]+/, '').toLowerCase();
    const timing = /\((\d+)t\)/.exec(label);
    let tick = label.startsWith('plates-1t') ? Math.max(0, end - 1) : end;
    if (timing) {
      tick = Math.min(end, anchor + Number(timing[1]));
      if (!label.startsWith('fail') && /flat|^(?:tap|hold|jump|[56]b late|4b (?:tap|hold))/.test(label)) anchor = tick;
    }
    return {tick, text};
  }) : jumps.map((tick, index) => {
    const coord = Math.abs(frames[tick][axis.toLowerCase()]) % 1;
    const change = coord - previous;
    const sign = change < 0 ? '-' : '+';
    const elapsed = tick - anchor;
    anchor = tick;
    previous = coord;
    const delta = Number.isNaN(change) ? '+.n/a' : sign + '.' + digits(Math.abs(change));
    return {tick, text: t('bridge.generatedJump', {
      index: index + 1,
      coord: digits(coord),
      sign: change < 0 ? ' §c' : ' §a',
      delta,
      elapsed
    })};
  });
  return {axis, end, rows, jumps: summary.jumps ?? jumps.length,
    time: summary.time ?? end / 20, status: summary.status};
}

export function createBridgeOverlay(root, data, prefix = '') {
  const info = bridgeSummary(data);
  const header = document.createElement('strong');
  const list = document.createElement('div');
  list.className = 'bridge-rows';
  const elements = info.rows.map(({text}) => coloredLine(text));
  list.append(...elements);
  root.replaceChildren(header, list);
  return tick => {
    const finished = tick >= info.end;
    const statusKey = finished && info.status === 'SUCCESS' ? 'bridge.status.success'
      : finished && info.status === 'FAILED' ? 'bridge.status.failed' : 'bridge.status.replay';
    const jumpKey = info.jumps === 1 ? 'bridge.jump.one' : 'bridge.jump.other';
    header.textContent = t('bridge.summary', {
      prefix,
      status: t(statusKey),
      time: (finished ? info.time : tick / 20).toFixed(2),
      jumps: t(jumpKey, {count: info.jumps}),
      axis: info.axis
    });
    elements.forEach((element, index) => { element.hidden = info.rows[index].tick > tick; });
    list.scrollTop = list.scrollHeight;
  };
}
