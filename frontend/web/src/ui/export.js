// SVG → PNG 导出：内嵌 Archivo 字体，保证导出的图片与页面一致（中文使用系统字体）
import { downloadBlob } from './dom.js';

let fontCss = null;

async function embeddedFontCss() {
  if (fontCss !== null) return fontCss;
  try {
    const res = await fetch(new URL('../../assets/fonts/archivo-latin-wdth-normal.woff2', import.meta.url));
    const buf = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    fontCss = `@font-face{font-family:'Archivo Variable';font-weight:100 900;font-stretch:62% 125%;src:url(data:font/woff2;base64,${btoa(bin)}) format('woff2');}`;
  } catch {
    fontCss = '';
  }
  return fontCss;
}

/** 把完整的 SVG 字符串栅格化为 PNG Blob。 */
export async function svgToPngBlob(svg, width, height, scale = 2) {
  const css = await embeddedFontCss();
  const withFont = css ? svg.replace(/<svg([^>]*)>/, `<svg$1><style>${css}</style>`) : svg;
  const url = URL.createObjectURL(new Blob([withFont], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'sync';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadSvgAsPng(svg, width, height, filename) {
  const blob = await svgToPngBlob(svg, width, height);
  downloadBlob(blob, filename);
}

/** 把页面上的 <svg> 元素包装成独立 SVG（加白底与标题）。 */
export function standaloneSvg(svgEl, { title = '', subtitle = '', background = '#f4f5f3', pad = 20 } = {}) {
  const w = svgEl.viewBox?.baseVal?.width || svgEl.getBoundingClientRect().width;
  const h = svgEl.viewBox?.baseVal?.height || svgEl.getBoundingClientRect().height;
  const head = title ? 44 : 0;
  const width = Math.ceil(w + pad * 2);
  const height = Math.ceil(h + pad * 2 + head);
  const clone = svgEl.cloneNode(true);
  for (const attr of ['width', 'height', 'style', 'class', 'x', 'y']) clone.removeAttribute(attr);
  clone.querySelectorAll('[data-export="skip"]').forEach((n) => n.remove());
  const inner = new XMLSerializer().serializeToString(clone)
    .replace(/^<svg/, `<svg x="${pad}" y="${pad + head}" width="${w}" height="${h}"`);
  const font = "'Archivo Variable','PingFang SC','Microsoft YaHei',sans-serif";
  const titleSvg = title
    ? `<text x="${pad}" y="${pad + 16}" font-family="${font}" font-size="16" font-weight="700" fill="#141b22">${escXml(title)}</text>` +
      (subtitle ? `<text x="${pad}" y="${pad + 34}" font-family="${font}" font-size="12" fill="#4b5560">${escXml(subtitle)}</text>` : '')
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${background}"/>${titleSvg}${inner}</svg>`;
  return { svg, width, height };
}

export function escXml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}
