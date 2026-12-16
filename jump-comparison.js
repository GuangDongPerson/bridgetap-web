import {jumpSamples} from './comparison.js';
import {t} from './i18n.js';

const missing = '—';
const seconds = tick => t('unit.seconds', {value: (tick / 20).toFixed(2)});
const digits = value => String(value).padStart(3, '0');
const svgNS = 'http://www.w3.org/2000/svg';

function svgNode(name, attributes = {}, text) {
  const node = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawChart(root, series, label, ceiling, format) {
  const count = Math.max(...series.map(values => values.length));
  if (!series.some(values => values.some(value => value != null))) {
    root.textContent = t('jumpChart.noData');
    return;
  }
  const width = 500, height = 205, left = 43, top = 14, right = 482, bottom = 161;
  const x = index => count <= 1 ? (left + right) / 2 : left + index / (count - 1) * (right - left);
  const y = value => bottom - value / ceiling * (bottom - top);
  const chart = svgNode('svg', {viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': label});
  for (let i = 0; i <= 4; i++) {
    const value = Math.round(i * ceiling / 4), line = y(value);
    chart.append(svgNode('line', {x1:left, y1:line, x2:right, y2:line, class:'jump-chart-grid'}),
      svgNode('text', {x:left - 7, y:line + 4, 'text-anchor':'end'}, format(value)));
  }
  const stride = Math.max(1, Math.ceil(count / 8));
  for (let i = 0; i < count; i++) {
    if (i % stride === 0 || (i === count - 1 && i % stride > stride / 2)) {
      chart.append(svgNode('text', {x:x(i), y:180, 'text-anchor':'middle'}, i + 1));
    }
  }
  chart.append(svgNode('text', {x: (left + right) / 2, y:200, 'text-anchor':'middle'}, t('jumpChart.jumpNumber')));
  series.forEach((values, run) => {
    let path = '', connected = false;
    const points = [];
    const key = run === 0 ? 'a' : 'b';
    values.forEach((value, i) => {
      if (value == null) { connected = false; return; }
      path += (connected ? 'L' : 'M') + x(i) + ' ' + y(value) + ' ';
      connected = true;
      if (count <= 100) {
        const point = svgNode('circle', {cx:x(i), cy:y(value), r:run === 0 ? 4 : 2.5, class:'jump-chart-' + key});
        point.append(svgNode('title', {}, t('jumpChart.tooltip', {
          run: key.toUpperCase(),
          jump: i + 1,
          value: format(value)
        })));
        points.push(point);
      }
    });
    chart.append(svgNode('path', {d:path, class:'jump-chart-line jump-chart-' + key}), ...points);
  });
  root.replaceChildren(chart);
}

function jumpRows(a, b) {
  function pair(first, second, render) {
    return t('jumpChart.pair', {
      a: first == null ? missing : render(first),
      b: second == null ? missing : render(second)
    });
  }
  return Array.from({length: Math.max(a.length, b.length)}, (_, i) => {
    const first = a[i], second = b[i];
    return [
      i + 1,
      first ? seconds(first.tick) : missing,
      second ? seconds(second.tick) : missing,
      first && second ? seconds(second.tick - first.tick) : missing,
      pair(first?.momentum, second?.momentum, digits),
      pair(first?.cps, second?.cps, cps => cps.join(' / ')),
      pair(first, second, jump => jump.yaw.toFixed(2) + '° / ' + jump.pitch.toFixed(2) + '°'),
      pair(first?.keys, second?.keys, keys => keys.join(' + ') || t('comparison.none'))
    ];
  });
}

export function renderJumpComparison(replayA, replayB, renderRows) {
  const a = jumpSamples(replayA), b = jumpSamples(replayB);
  const rows = jumpRows(a, b);
  renderRows(document.getElementById('comparison-jumps'), rows);
  document.getElementById('no-comparison-jumps').hidden = rows.length > 0;
  drawChart(document.getElementById('momentum-chart'), [a, b].map(run => run.map(jump => jump.momentum)),
    t('jumpChart.momentumAria'), 1000, value => value === 1000 ? '1.000' : '.' + digits(value));
  const button = document.getElementById('cps-button');
  const paintCps = () => {
    const series = [a, b].map(run => run.map(jump => jump.cps?.[Number(button.value)]));
    const max = Math.max(0, ...series.flatMap(run => run.filter(value => value != null)));
    const buttonLabel = t(['comparison.cps.left', 'comparison.cps.right', 'comparison.cps.middle'][Number(button.value)]);
    drawChart(document.getElementById('cps-chart'), series, t('jumpChart.cpsAria', {button: buttonLabel}),
      Math.max(4, Math.ceil(max / 4) * 4), String);
  };
  button.onchange = paintCps;
  paintCps();
}
