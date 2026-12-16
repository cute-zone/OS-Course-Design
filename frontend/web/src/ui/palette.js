// 进程配色：8 色分类色板（已用色觉模拟校验相邻可分性），第 9 个起叠加纹理而不是生成新颜色。
export const PROCESS_COLORS = ['#2f6fd6', '#e5672b', '#0e9f86', '#dc9b00', '#dc6a9d', '#23892f', '#6a4ce2', '#d8413f'];

export const INK = '#141b22';
export const INK_2 = '#4b5560';
export const INK_3 = '#7f8993';
export const PANEL = '#f4f5f3';
export const WELL = '#eaece9';
export const RULE = '#c9cfcb';
export const RULE_SOFT = '#dadedb';
export const FONT = "'Archivo Variable', 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans CJK SC', system-ui, sans-serif";

// 实验图：CPU 密集 / I/O 密集两组负载用前两个分类色
export const SERIES = { cpu: PROCESS_COLORS[0], io: PROCESS_COLORS[1] };
export const EMPHASIS = '#b42d26';

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const TEXT_ON = new Map(PROCESS_COLORS.map((c) => [c, contrast(c, '#ffffff') >= contrast(c, INK) ? '#ffffff' : INK]));

/** index 为进程在输入中的序号。variant 0 为纯色，1–3 为纹理（斜线 45°、斜线 135°、点阵）。 */
export function processStyle(index) {
  const fill = PROCESS_COLORS[index % PROCESS_COLORS.length];
  const variant = Math.floor(index / PROCESS_COLORS.length) % 4;
  return { fill, text: TEXT_ON.get(fill), variant };
}

/** CSS 背景纹理（令牌、色块等 HTML 元素使用）。 */
export function cssTexture(variant) {
  if (variant === 1) return 'repeating-linear-gradient(45deg, rgba(255,255,255,.55) 0 1.5px, transparent 1.5px 5px)';
  if (variant === 2) return 'repeating-linear-gradient(135deg, rgba(255,255,255,.55) 0 1.5px, transparent 1.5px 5px)';
  if (variant === 3) return 'radial-gradient(rgba(255,255,255,.7) 1px, transparent 1.3px) 0 0 / 4px 4px';
  return 'none';
}

/** 给 HTML 元素设置 --c 与 --tex 变量。 */
export function paintVars(el, index) {
  const s = processStyle(index);
  el.style.setProperty('--c', s.fill);
  el.style.setProperty('--tex', cssTexture(s.variant));
  return s;
}

/** SVG <defs>：纹理与上下文切换斜纹。 */
export function svgDefs(prefix) {
  return `<defs>
    <pattern id="${prefix}-t1" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.6" height="5" fill="rgba(255,255,255,.55)"/></pattern>
    <pattern id="${prefix}-t2" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(135)"><rect width="1.6" height="5" fill="rgba(255,255,255,.55)"/></pattern>
    <pattern id="${prefix}-t3" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="rgba(255,255,255,.7)"/></pattern>
    <pattern id="${prefix}-sw" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(135)"><rect width="6" height="6" fill="${WELL}"/><rect width="2.2" height="6" fill="${INK_2}"/></pattern>
    <pattern id="${prefix}-io" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.4" height="4" fill="${INK_3}"/></pattern>
  </defs>`;
}
