// 指标表：单进程指标 + 全局均值 + 回放校验结果。回放时未完成的进程指标以浅色显示。
import { h, esc, icon } from './dom.js';
import { processStyle } from './palette.js';
import { fmt } from '../model/analysis.js';
import { hasIo } from '../model/processes.js';

const COLS = [
  ['first', '首次运行'], ['completion', '完成'], ['turnaround', '周转'], ['weighted', '带权周转'], ['waiting', '等待'], ['response', '响应'],
];

export function createMetrics(host) {
  const averages = h('div.averages');
  const wrap = h('div.table-wrap');
  const verify = h('div.verify');
  host.replaceChildren(averages, wrap, verify);
  let rowsByPid = new Map();
  let lastDone = new Set();

  function setResult(result, processes, check) {
    if (!result) {
      averages.replaceChildren();
      wrap.replaceChildren();
      verify.replaceChildren();
      return;
    }
    const a = result.averages;
    const ww = result.wakeWait;
    averages.replaceChildren(
      ...[['turnaround', '平均周转时间'], ['weighted', '平均带权周转'], ['waiting', '平均等待时间'], ['response', '平均响应时间']]
        .map(([k, label]) => h('div.avg', h('span', label), h('b', fmt(a[k], 3)))),
      ...(ww ? [h('div.avg', { title: 'I/O 结束到同一进程重新获得 CPU 的平均等待，含切换开销；立即分派记为 0' },
        h('span', '平均唤醒等待'),
        ww.count ? h('b', fmt(ww.mean, 3)) : h('b.no-sample', '无样本'),
        h('small', ww.count ? `${ww.count} 次唤醒` : '未启用 I/O 或无唤醒'))] : []),
    );
    averages.dataset.cols = ww ? '5' : '4';
    const io = hasIo(processes);
    const byPid = new Map(processes.map((p, i) => [p.pid, { ...p, index: i }]));
    const head = ['进程', '到达', '服务', '优先级', ...(io ? ['I/O'] : []), ...COLS.map((c) => c[1])];
    let html = '<table class="data"><thead><tr>' + head.map((t, i) => `<th${i === (io ? 5 : 4) ? ' class="sep"' : ''} scope="col">${t}</th>`).join('') + '</tr></thead><tbody>';
    for (const r of result.rows) {
      const p = byPid.get(r.pid);
      const st = processStyle(p.index);
      html += `<tr data-pid="${esc(r.pid)}"><td class="pid"><span class="sw" style="background:${st.fill}"></span>${esc(r.pid)}</td>` +
        `<td class="input-col">${p.arrival}</td><td class="input-col">${p.service}</td><td class="input-col">${p.priority}</td>` +
        (io ? `<td class="input-col">${p.ioEvery ? `${p.ioEvery}/${p.ioDuration}` : '—'}</td>` : '') +
        COLS.map(([k], i) => `<td${i === 0 ? ' class="sep"' : ''}>${fmt(r[k], 3)}</td>`).join('') + '</tr>';
    }
    html += `</tbody><tfoot><tr><td>平均</td><td></td><td></td><td></td>${io ? '<td></td>' : ''}<td class="sep"></td><td></td>` +
      ['turnaround', 'weighted', 'waiting', 'response'].map((k) => `<td>${fmt(a[k], 3)}</td>`).join('') + '</tr></tfoot></table>';
    wrap.innerHTML = html;
    rowsByPid = new Map([...wrap.querySelectorAll('tbody tr')].map((tr) => [tr.dataset.pid, tr]));
    lastDone = new Set();

    if (check?.ok) {
      verify.className = 'verify ok';
      verify.replaceChildren(icon('check'), h('span', h('b', '回放校验通过'), `：由事件流复算的首次运行、完成时刻、等待时间${check.wakeChecked ? '与唤醒等待' : ''}与后端结果逐项一致，${result.timeline.length} 段时间线逐段核对 CPU 状态无误。`));
    } else if (check) {
      verify.className = 'verify bad';
      const m = check.mismatches[0];
      const a0 = check.anomalies[0];
      verify.replaceChildren(icon('warn'), h('span', h('b', '回放校验发现差异'), m ? `：${m.pid ?? ''} ${m.field} 期望 ${m.expected}，回放得到 ${m.actual}` : `：${a0?.message ?? ''}（事件 #${(a0?.index ?? 0) + 1}）`, '。请把输入与截图记录到联调 issue。'));
    }
  }

  function update(snap) {
    const done = new Set(snap.done.map((p) => p.pid));
    for (const [pid, tr] of rowsByPid) {
      const isDone = done.has(pid);
      tr.classList.toggle('pending', !isDone);
      tr.classList.toggle('just', isDone && !lastDone.has(pid) && snap.current?.pid === pid);
    }
    lastDone = done;
  }

  return { setResult, update };
}
