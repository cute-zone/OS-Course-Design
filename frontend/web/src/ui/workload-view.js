// 工作负载视图：手动录入、文件导入导出、随机生成
import { h, button, downloadText, toast, stamp } from './dom.js';
import { processStyle } from './palette.js';
import { demandSvg } from './demand.js';
import { validateProcesses, nextPid, hasIo } from '../model/processes.js';
import { parseWorkloadFile, exportCsv, exportJson, WorkloadParseError, FORMAT_HELP } from '../model/io.js';
import { PRESETS } from '../model/presets.js';
import { LIMITS } from '../model/constants.js';

const COLS = [
  ['pid', 'pid', 'text'],
  ['arrival', '到达 arrival', 'num'],
  ['service', '服务 service', 'num'],
  ['priority', '优先级 priority', 'num'],
  ['ioEvery', 'I/O 周期 ioEvery', 'num'],
  ['ioDuration', 'I/O 时长 ioDuration', 'num'],
];

export function createWorkloadView(root, { store, actions }) {
  let showIo = hasIo(store.get().workload.processes);
  let renderedVersion = -1;

  // —— 工具条 ——
  const fileIn = h('input', { type: 'file', accept: '.json,.csv,.txt,application/json,text/csv', hidden: true });
  const ioToggle = h('input', { type: 'checkbox', id: 'io-toggle' });
  const toolbar = h('div.toolbar',
    button(PRESETS.three.label, { onClick: () => actions.setWorkload(PRESETS.three.processes, PRESETS.three.label) }),
    button(PRESETS.standard.label, { onClick: () => actions.setWorkload(PRESETS.standard.processes, PRESETS.standard.label) }),
    h('span.sep'),
    button('导入 JSON / CSV', { iconName: 'upload', onClick: () => fileIn.click() }),
    button('导出 JSON', { iconName: 'download', onClick: () => exportAs('json') }),
    button('导出 CSV', { iconName: 'download', onClick: () => exportAs('csv') }),
    h('span.grow'),
    h('label.io-toggle', ioToggle, '显示 I/O 列'),
    h('span.sep'),
    button('新增进程', { iconName: 'plus', cls: 'solid', onClick: addRow }),
    button('清空', { cls: 'quiet', onClick: () => actions.setWorkload([], '空白') }),
    fileIn,
  );
  const stats = h('div.wl-stats');
  const tableWrap = h('div.table-wrap', { style: { maxHeight: '560px' } });
  const errList = h('ul.err-list', { hidden: true });
  const tablePanel = h('section.panel', h('div.panel-head', h('h2', '进程表'), h('span.hint', '修改后自动重新模拟；Tab 在单元格间移动，最后一格按 Enter 新增一行')), toolbar, stats, tableWrap, errList);

  const demandHost = h('div.chart-wrap');
  const demandPanel = h('section.panel', h('div.panel-head', h('h2', '负载形状'), h('span.hint', '横条从到达时刻开始，长度为服务时间；这是输入，不是调度结果')), demandHost);

  // —— 随机生成 ——
  const g = store.get().generator;
  const genFields = {
    count: h('input.input', { type: 'number', min: 1, max: 100, value: g.count, inputMode: 'numeric' }),
    seed: h('input.input', { type: 'number', min: 0, max: LIMITS.generate.seed.max, value: g.seed, inputMode: 'numeric' }),
    arrivalMin: h('input.input', { type: 'number', min: 0, max: 10000, value: g.arrival[0], 'aria-label': '到达时间下限' }),
    arrivalMax: h('input.input', { type: 'number', min: 0, max: 10000, value: g.arrival[1], 'aria-label': '到达时间上限' }),
    serviceMin: h('input.input', { type: 'number', min: 1, max: 10000, value: g.service[0], 'aria-label': '服务时间下限' }),
    serviceMax: h('input.input', { type: 'number', min: 1, max: 10000, value: g.service[1], 'aria-label': '服务时间上限' }),
  };
  let distribution = g.distribution;
  const distGlyph = {
    uniform: '<svg viewBox="0 0 100 26" aria-hidden="true">' + Array.from({ length: 10 }, (_, i) => `<rect x="${i * 10 + 1}" y="9" width="8" height="17" rx="1" fill="#7f8993"/>`).join('') + '</svg>',
    triangular: '<svg viewBox="0 0 100 26" aria-hidden="true">' + Array.from({ length: 10 }, (_, i) => { const hh = 4 + 20 * (1 - Math.abs(i - 4.5) / 5); return `<rect x="${i * 10 + 1}" y="${26 - hh}" width="8" height="${hh}" rx="1" fill="#7f8993"/>`; }).join('') + '</svg>',
  };
  const distBtns = ['uniform', 'triangular'].map((d) => {
    const b = h('button', { type: 'button', dataset: { d } }, h('b', d === 'uniform' ? '均匀 uniform' : '三角 triangular'), h('span', { html: distGlyph[d] }), h('span', d === 'uniform' ? '区间内各值等概率' : '两次均匀取平均，偏向中间'));
    b.addEventListener('click', () => { distribution = d; syncDist(); });
    return b;
  });
  const syncDist = () => distBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.d === distribution)));
  syncDist();
  const genErr = h('div.err-text', { role: 'alert' });
  const genBtn = button('生成并载入', { cls: 'solid big', onClick: generate });
  const dice = button('', { iconName: 'dice', cls: 'icon', title: '随机种子', onClick: () => { genFields.seed.value = String(Math.floor(Math.random() * 1e6)); } });
  const genPanel = h('section.panel',
    h('div.panel-head', h('h2', '随机生成'), h('span.hint', '后端生成，同一种子可复现')),
    h('div.panel-body.gen-form',
      h('div.gen-grid',
        h('label.field', h('span', '进程数 count（1–100）'), genFields.count),
        h('label.field', h('span', '随机种子 seed'), h('div', { style: { display: 'flex', gap: '6px' } }, genFields.seed, dice)),
      ),
      h('div.field', h('span', '到达时间区间 arrival'), h('div.pair', genFields.arrivalMin, h('i', '至'), genFields.arrivalMax)),
      h('div.field', h('span', '服务时间区间 service'), h('div.pair', genFields.serviceMin, h('i', '至'), genFields.serviceMax)),
      h('div.field', h('span', '分布 distribution'), h('div.dist-choice', ...distBtns)),
      genErr,
      genBtn,
    ));

  const helpPanel = h('section.panel.format-help',
    h('div.panel-head', h('h2', '文件格式')),
    h('div.panel-body',
      h('div.hint', 'CSV：首行为表头，列顺序任意，逗号、分号或制表符分隔'),
      h('pre', FORMAT_HELP.csv),
      h('div.hint', 'JSON：进程数组，或含 processes 的对象（可附带 algorithm、quantum 等参数，导入时一并恢复）'),
      h('pre', FORMAT_HELP.json),
      h('ul',
        h('li', 'pid 唯一、非空、不超过 32 字符；arrival 0–10000；service 1–10000'),
        h('li', 'priority 0–999，数字越小越优先，缺省为 0'),
        h('li', 'ioEvery 与 ioDuration 同时为 0（不启用）或同时为正整数'),
        h('li', '表头也可写中文：进程、到达时间、服务时间、优先级'),
        h('li', '也可以直接把文件拖进本页'),
      )));

  root.replaceChildren(h('div.wl-main', tablePanel, demandPanel), h('aside.wl-side', genPanel, helpPanel));

  // —— 表格 ——
  function renderTable(processes) {
    const cols = COLS.filter(([k]) => showIo || (k !== 'ioEvery' && k !== 'ioDuration'));
    const table = h('table.data.proc-table');
    table.append(h('thead', h('tr', h('th', '#'), ...cols.map(([, label]) => h('th', { scope: 'col' }, label)), h('th', h('span.sr', '操作')))));
    const body = h('tbody');
    processes.forEach((p, row) => {
      const st = processStyle(row);
      const tr = h('tr', { dataset: { row } }, h('td.idx.num', h('span.sw', { style: { background: st.fill, marginRight: '6px' } }), row + 1));
      for (const [field, label, kind] of cols) {
        const input = h('input.input', {
          type: 'text', inputMode: kind === 'num' ? 'numeric' : 'text', value: p[field] ?? (kind === 'num' ? 0 : ''),
          'aria-label': `第 ${row + 1} 行 ${label}`, dataset: { row, field }, spellcheck: false, autocomplete: 'off',
        });
        tr.append(h('td' + (field === 'pid' ? '.pid-cell' : ''), input));
      }
      tr.append(h('td.ctl', button('', { iconName: 'close', cls: 'icon quiet', title: `删除第 ${row + 1} 行`, onClick: () => removeRow(row) })));
      body.append(tr);
    });
    table.append(body);
    tableWrap.replaceChildren(table);
    if (!processes.length) {
      tableWrap.append(h('div.empty-state', h('strong', '还没有进程'), h('span', '新增一行、载入示例、随机生成，或拖入 JSON / CSV 文件'), h('div', { style: { display: 'flex', gap: '8px' } }, button('新增进程', { cls: 'solid', iconName: 'plus', onClick: addRow }), button(PRESETS.three.label, { onClick: () => actions.setWorkload(PRESETS.three.processes, PRESETS.three.label) }))));
    }
  }

  tableWrap.addEventListener('input', (e) => {
    const input = e.target.closest('input[data-field]');
    if (!input) return;
    actions.editCell(Number(input.dataset.row), input.dataset.field, input.value);
  });
  tableWrap.addEventListener('keydown', (e) => {
    const input = e.target.closest('input[data-field]');
    if (!input || e.key !== 'Enter') return;
    const n = store.get().workload.processes.length;
    if (Number(input.dataset.row) === n - 1) { e.preventDefault(); addRow(); }
  });

  function markErrors(processes) {
    const { errors } = validateProcesses(processes);
    // 每次重新校验都清掉上一次的红框与错误提示，避免改回有效值后仍残留旧信息
    for (const el of tableWrap.querySelectorAll('input[data-field]')) {
      el.removeAttribute('aria-invalid');
      el.removeAttribute('title');
    }
    for (const tr of tableWrap.querySelectorAll('tr.has-error')) tr.classList.remove('has-error');
    for (const e of errors) {
      if (e.row < 0) continue;
      const tr = tableWrap.querySelector(`tr[data-row="${e.row}"]`);
      tr?.classList.add('has-error');
      const input = tr?.querySelector(`input[data-field="${e.field}"]`);
      input?.setAttribute('aria-invalid', 'true');
      if (input) input.title = e.message;
    }
    const shown = errors.slice(0, 8);
    errList.hidden = !errors.length;
    errList.replaceChildren(...shown.map((e) => h('li', e.row >= 0 ? `第 ${e.row + 1} 行：${e.message}` : e.message)), ...(errors.length > 8 ? [h('li', `另有 ${errors.length - 8} 处`)] : []));
    if (!showIo && errors.some((e) => e.field === 'ioEvery' || e.field === 'ioDuration')) {
      showIo = true;
      ioToggle.checked = true;
      renderTable(processes);
      markErrors(processes);
    }
  }

  function renderStats(processes) {
    const valid = validateProcesses(processes);
    const ps = valid.processes.filter((p) => Number.isInteger(p.arrival) && Number.isInteger(p.service));
    const n = processes.length;
    if (!ps.length) { stats.replaceChildren(h('span', h('b', n), '个进程')); return; }
    const arr = ps.map((p) => p.arrival);
    const total = ps.reduce((s, p) => s + p.service, 0);
    const io = ps.filter((p) => p.ioEvery > 0).length;
    stats.replaceChildren(
      h('span', h('b', n), '个进程'),
      h('span', h('b', `${Math.min(...arr)}–${Math.max(...arr)}`), '到达区间'),
      h('span', h('b', total), '总服务时间'),
      h('span', h('b', io), '个启用 I/O'),
      h('span.hint', '来源：' + store.get().workload.source),
    );
  }

  function addRow() {
    const list = store.get().workload.processes;
    if (list.length >= LIMITS.processes.max) { toast(`进程数已达上限 ${LIMITS.processes.max}`, { kind: 'error' }); return; }
    const last = list[list.length - 1];
    const arrival = last && Number.isInteger(Number(last.arrival)) ? Number(last.arrival) + 1 : 0;
    actions.setWorkload([...list, { pid: nextPid(list), arrival, service: 3, priority: 0, ioEvery: 0, ioDuration: 0 }], store.get().workload.source, { undoable: false, focusLast: true });
  }
  function removeRow(row) {
    const list = store.get().workload.processes;
    actions.setWorkload(list.filter((_, i) => i !== row), store.get().workload.source, { undoMessage: `已删除第 ${row + 1} 行` });
  }

  function exportAs(kind) {
    const { workload, params } = store.get();
    const check = validateProcesses(workload.processes);
    if (!check.ok) { toast('进程表有错误，修正后再导出', { kind: 'error' }); return; }
    if (kind === 'json') downloadText(exportJson(check.processes, params), `processes-${stamp()}.json`, 'application/json');
    else downloadText(exportCsv(check.processes), `processes-${stamp()}.csv`, 'text/csv');
    toast(`已导出 ${check.processes.length} 个进程（${kind.toUpperCase()}）`);
  }

  async function importFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseWorkloadFile(file.name, text);
      const extra = parsed.params ? '，并恢复了文件中的调度参数' : '';
      const warn = parsed.warnings.length ? `（${parsed.warnings.join('；')}）` : '';
      showIo = hasIo(parsed.processes);
      ioToggle.checked = showIo;
      actions.setWorkload(parsed.processes, `文件 ${file.name}`, { params: parsed.params, undoMessage: `已从 ${file.name} 导入 ${parsed.processes.length} 个进程${extra}${warn}` });
    } catch (err) {
      if (err instanceof WorkloadParseError) {
        const first = err.errors.slice(0, 3).map((e) => e.message).join('；');
        toast(`无法导入 ${file.name}：${first}${err.errors.length > 3 ? `；另有 ${err.errors.length - 3} 处` : ''}`, { kind: 'error', duration: 9000 });
      } else {
        toast(`无法读取 ${file.name}：${err.message}`, { kind: 'error' });
      }
    } finally {
      fileIn.value = '';
    }
  }
  fileIn.addEventListener('change', () => importFile(fileIn.files[0]));
  ioToggle.checked = showIo;
  ioToggle.addEventListener('change', () => { showIo = ioToggle.checked; renderedVersion = -1; render(store.get()); });

  // 拖放导入（整页）
  let dragDepth = 0;
  const overlay = h('div.dropzone', { hidden: true }, h('div', '松开以导入进程表', h('small', '支持 .json 与 .csv')));
  document.body.append(overlay);
  const isFileDrag = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!isFileDrag(e)) return; dragDepth++; overlay.hidden = false; });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
  window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay.hidden = true;
    const file = e.dataTransfer.files[0];
    if (store.get().view !== 'workload') location.hash = '#workload';
    importFile(file);
  });

  // —— 随机生成 ——
  function readGenerator() {
    const int = (el) => (/^\s*\d+\s*$/.test(el.value) ? Number(el.value) : NaN);
    const o = {
      count: int(genFields.count), seed: int(genFields.seed),
      arrival: [int(genFields.arrivalMin), int(genFields.arrivalMax)],
      service: [int(genFields.serviceMin), int(genFields.serviceMax)],
      distribution,
    };
    const L = LIMITS.generate;
    const errs = [];
    const bad = (el, msg) => { el.setAttribute('aria-invalid', 'true'); errs.push(msg); };
    Object.values(genFields).forEach((el) => el.removeAttribute('aria-invalid'));
    if (!(o.count >= L.count.min && o.count <= L.count.max)) bad(genFields.count, 'count 应为 1–100 的整数');
    if (!(o.seed >= 0 && o.seed <= L.seed.max)) bad(genFields.seed, 'seed 应为 0–4294967295 的整数');
    if (!(o.arrival[0] >= 0 && o.arrival[0] <= 10000)) bad(genFields.arrivalMin, '到达时间下限应为 0–10000');
    if (!(o.arrival[1] >= o.arrival[0] && o.arrival[1] <= 10000)) bad(genFields.arrivalMax, '到达时间上限应 ≥ 下限且 ≤ 10000');
    if (!(o.service[0] >= 1 && o.service[0] <= 10000)) bad(genFields.serviceMin, '服务时间下限应为 1–10000');
    if (!(o.service[1] >= o.service[0] && o.service[1] <= 10000)) bad(genFields.serviceMax, '服务时间上限应 ≥ 下限且 ≤ 10000');
    return { options: o, errors: errs };
  }
  async function generate() {
    const { options, errors } = readGenerator();
    genErr.textContent = errors.join('；');
    if (errors.length) return;
    genBtn.disabled = true;
    genBtn.textContent = '生成中…';
    try {
      await actions.generate(options);
    } catch (err) {
      genErr.textContent = err.message;
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = '生成并载入';
    }
  }

  function render(state) {
    const wl = state.workload;
    if (wl.version !== renderedVersion) {
      renderedVersion = wl.version;
      renderTable(wl.processes);
      if (wl.focusLast) {
        const inputs = tableWrap.querySelectorAll('tbody tr:last-child input');
        inputs[0]?.focus();
        inputs[0]?.select();
      }
    }
    markErrors(wl.processes);
    renderStats(wl.processes);
    const width = Math.max(320, demandHost.clientWidth - 28 || 700);
    demandHost.innerHTML = demandSvg(wl.processes, { width }) || '<div class="hint">进程表有效后在此显示负载形状</div>';
  }

  return { render, onShow: () => render(store.get()) };
}

