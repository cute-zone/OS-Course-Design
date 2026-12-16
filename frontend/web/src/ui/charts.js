// SVG 图表基础件：刻度、比例尺、坐标轴。所有样式写成内联属性，便于直接导出 PNG。
import { INK, INK_2, INK_3, RULE, RULE_SOFT, FONT } from './palette.js';
import { escXml } from './export.js';

export const AXIS_TEXT = `font-family="${escXml(FONT)}" font-size="11" fill="${INK_2}"`;

export function niceTicks(min, max, count = 5) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count + 0.5) ?? 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(Number(v.toFixed(10)));
  return { lo, hi, step, ticks };
}

export function linear([d0, d1], [r0, r1]) {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v) => r0 + (v - d0) * k;
}

export function tickLabel(v) {
  if (Math.abs(v) >= 1000) return String(Math.round(v));
  return String(Number(v.toFixed(2)));
}

export const textW = (s, size = 11) => [...String(s)].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? size : size * 0.6), 0);

/** 水平网格 + 左侧数值刻度。 */
export function yGrid(ticks, y, x0, x1) {
  return ticks.map((t) => `<line x1="${x0}" x2="${x1}" y1="${y(t)}" y2="${y(t)}" stroke="${RULE_SOFT}"/>` +
    `<text x="${x0 - 8}" y="${y(t) + 4}" text-anchor="end" ${AXIS_TEXT} style="font-variant-numeric:tabular-nums">${tickLabel(t)}</text>`).join('');
}

/** 竖直网格 + 底部数值刻度。 */
export function xGrid(ticks, x, y0, y1, { labels = true } = {}) {
  return ticks.map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="${y0}" y2="${y1}" stroke="${RULE_SOFT}"/>` +
    (labels ? `<text x="${x(t)}" y="${y1 + 16}" text-anchor="middle" ${AXIS_TEXT} style="font-variant-numeric:tabular-nums">${tickLabel(t)}</text>` : '')).join('');
}

export function baseline(x0, x1, y) {
  return `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="${RULE}"/>`;
}

export function svgOpen(width, height, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escXml(label)}" font-family="${escXml(FONT)}">`;
}

export { INK, INK_2, INK_3, RULE, RULE_SOFT };
