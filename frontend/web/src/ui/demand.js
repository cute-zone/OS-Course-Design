// 负载需求图：每个进程一条横条，从到达时刻起，长度为服务时间（不是调度结果，只是输入的形状）
import { esc } from './dom.js';
import { processStyle, INK_2, INK_3, RULE_SOFT, FONT } from './palette.js';
import { parseInteger } from '../model/processes.js';

export function demandSvg(processes, { width = 600, height, compact = false } = {}) {
  const rows = processes
    .map((p, i) => ({ pid: String(p.pid ?? ''), a: parseInteger(p.arrival), s: parseInteger(p.service), io: parseInteger(p.ioEvery, 0) > 0, i }))
    .filter((r) => Number.isInteger(r.a) && Number.isInteger(r.s) && r.s > 0);
  if (!rows.length) return '';
  const end = Math.max(...rows.map((r) => r.a + r.s), 1);
  const labelW = compact ? 0 : 64;
  const axisH = compact ? 0 : 20;
  const rowH = compact ? Math.max(1.5, Math.min(6, ((height ?? 36) - 2) / rows.length)) : 18;
  const H = height ?? axisH + rows.length * rowH + 6;
  const plotW = width - labelW - (compact ? 0 : 12);
  const x = (t) => labelW + (t / end) * plotW;
  let s = `<svg class="demand-chart" viewBox="0 0 ${width} ${H}" width="${width}" height="${H}" role="img" aria-label="工作负载需求图：横条起点为到达时刻，长度为服务时间">`;
  if (!compact) {
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((v) => (v / end) * plotW >= 44) ?? 10000;
    for (let t = 0; t <= end; t += step) {
      s += `<line x1="${x(t)}" x2="${x(t)}" y1="${axisH - 4}" y2="${H}" stroke="${RULE_SOFT}"/>`;
      s += `<text x="${x(t)}" y="${axisH - 8}" text-anchor="middle" font-size="10.5" fill="${INK_3}" font-family="${FONT}">${t}</text>`;
    }
  }
  rows.forEach((r, k) => {
    const y = axisH + k * rowH;
    const st = processStyle(r.i);
    const bh = compact ? Math.max(1, rowH - 1) : rowH - 7;
    if (!compact) s += `<text x="${labelW - 8}" y="${y + rowH / 2 + 4}" text-anchor="end" font-size="11.5" font-weight="650" fill="${INK_2}" font-family="${FONT}">${esc(r.pid.length > 8 ? r.pid.slice(0, 7) + '…' : r.pid)}</text>`;
    s += `<rect x="${x(r.a)}" y="${y + (rowH - bh) / 2}" width="${Math.max(1, x(r.a + r.s) - x(r.a))}" height="${bh}" rx="${compact ? 0.5 : 2}" fill="${st.fill}"><title>${esc(r.pid)}：到达 ${r.a}，服务 ${r.s}</title></rect>`;
    if (!compact && r.io) s += `<text x="${x(r.a + r.s) + 4}" y="${y + rowH / 2 + 4}" font-size="10" fill="${INK_3}" font-family="${FONT}">I/O</text>`;
  });
  return s + '</svg>';
}
