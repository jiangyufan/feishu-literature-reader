// PDF 本地解析：pdfjs-dist 3.x（纯 JS，无 Python 依赖）
import * as pdfjsLib from 'pdfjs-dist';
// @ts-ignore vite ?url 导入 worker 资源
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.js?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl as unknown as string;

/** v6.24.4：给任意 Promise 加超时（防 pdf.js 在损坏页/异常字体上无限挂起） */
function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }).catch((e) => { clearTimeout(t); reject(e); });
  });
}

/** 解析 PDF 二进制为纯文本（含每页字符量统计）。
 *  v6.24.4：每页 15s / 整档 3min 超时保护；单页失败不炸全程（记占位继续）；
 *  支持 AbortSignal——「停止」按钮现在对解析阶段也有效。 */
export async function parsePdf(
  data: ArrayBuffer,
  opts: { maxChars?: number; onProgress?: (page: number, total: number) => void; signal?: AbortSignal } = {}
): Promise<{ text: string; pages: number; truncated: boolean }> {
  const doc = await withTimeout(pdfjsLib.getDocument({ data }).promise, 30000, 'PDF 打开超时（30 秒）：文件可能损坏或加密，请确认 PDF 未加密后重试');
  const total = doc.numPages;
  const parts: string[] = [];
  let chars = 0;
  const maxChars = opts.maxChars ?? 200000;
  let truncated = false;
  let failedPages = 0;

  for (let p = 1; p <= total; p++) {
    if (opts.signal?.aborted) { await doc.destroy(); throw new DOMException('已停止', 'AbortError'); }
    let page;
    try {
      page = await withTimeout(doc.getPage(p), 15000, `第 ${p} 页读取超时`);
    } catch (e: any) {
      if (e?.name === 'AbortError') { await doc.destroy(); throw e; }
      failedPages += 1;
      parts.push(`\n【第 ${p} 页解析失败】\n`);
      opts.onProgress?.(p, total);
      continue;
    }
    let content;
    try {
      content = await withTimeout(page.getTextContent(), 15000, `第 ${p} 页文本提取超时`);
    } catch (e: any) {
      if (e?.name === 'AbortError') { await doc.destroy(); throw e; }
      failedPages += 1;
      parts.push(`\n【第 ${p} 页解析失败】\n`);
      opts.onProgress?.(p, total);
      continue;
    }
    // 按 y 坐标分行拼装，保留基本阅读顺序
    let lastY: number | null = null;
    let line = '';
    for (const item of content.items as any[]) {
      if (typeof item.str !== 'string') continue;
      const y = item.transform ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
        parts.push(line);
        line = '';
      }
      line += item.str;
      if (item.hasEOL) {
        parts.push(line);
        line = '';
      }
      lastY = y;
    }
    if (line) parts.push(line);
    parts.push('\n');
    chars = parts.reduce((s, x) => s + x.length, 0);
    opts.onProgress?.(p, total);
    if (chars >= maxChars) {
      truncated = true;
      break;
    }
  }
  await doc.destroy();
  if (failedPages > 0 && typeof console !== 'undefined') {
    console.warn(`[parsePdf] ${failedPages}/${total} 页解析失败（已跳过，用占位行代替）`);
  }
  return { text: parts.join('\n'), pages: total, truncated };
}

/** 语义分段配置 */
export interface SegmentationOptions {
  /** 单段目标最大字符数（默认 24000，喂给模型的安全量） */
  maxTotalChars?: number;
  /** 单段最多跨多少页（默认 12） */
  maxPagesPerSeg?: number;
  /** 单段最小字符数，太短的块会向后合并而不是丢弃（默认 1200） */
  minCharsPerSeg?: number;
}

/** 把长文本按「自然语义边界」切成若干段：优先段落/空行/章节边界，而不是按字符数硬切。
 *  这样任意长度（几十页到上千页）的文献都能被完整、无重叠、无遗漏地覆盖。 */
export function semanticSegment(
  text: string,
  totalPages: number,
  opts: SegmentationOptions = {}
): { segment: string; pageStart: number; pageEnd: number }[] {
  const maxTotalChars = opts.maxTotalChars ?? 24000;
  const maxPagesPerSeg = opts.maxPagesPerSeg ?? 12;
  const minCharsPerSeg = opts.minCharsPerSeg ?? 1200;

  const allLines = (text || '').split('\n');
  if (!allLines.length || !text || !text.trim()) return [];

  // 平均每页多少行，用于估算页码
  const linesPerPage = totalPages > 0 ? Math.max(1, Math.ceil(allLines.length / totalPages)) : 30;

  // 找切分边界（行索引）
  const boundaries: number[] = [];
  let emptyRun = 0;
  let sinceCut = 0;
  let linesSinceCut = 0;

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const isEmpty = !line.trim();
    emptyRun = isEmpty ? emptyRun + 1 : 0;
    sinceCut += line.length + 1;
    linesSinceCut++;

    let hit = false;
    // 1) 连续 3 行以上空行 → 明确的段落/章节分隔
    if (emptyRun >= 3) hit = true;
    // 2) 已积累较多字符且出现空行 → 段落边界
    else if (sinceCut >= 12000 && emptyRun >= 2) hit = true;
    // 3) 已积累足够长（防单段过大）
    if (sinceCut >= maxTotalChars) hit = true;
    // 4) 跨页过多
    if (linesSinceCut >= maxPagesPerSeg * linesPerPage) hit = true;

    if (hit && sinceCut >= minCharsPerSeg) {
      boundaries.push(i);
      sinceCut = 0;
      linesSinceCut = 0;
      emptyRun = 0;
    }
  }

  // 兜底：整篇都没找到自然边界（比如没有空行的纯文本）→ 按页硬切，并向前吸附到最近的空行
  if (!boundaries.length) {
    const step = Math.max(1, Math.round(maxPagesPerSeg * linesPerPage));
    for (let i = step; i < allLines.length; i += step) {
      let segEnd = i;
      let guard = 0;
      while (segEnd > i - step && segEnd > 0 && allLines[segEnd].trim() && guard < 200) {
        segEnd--;
        guard++;
      }
      if (segEnd > 0) boundaries.push(segEnd);
    }
  }

  // 生成段（保证严格连续、不重叠、不丢字）
  const segments: { segment: string; pageStart: number; pageEnd: number }[] = [];
  let lastCut = 0;
  let pageAccum = 1;
  let pending: string[] = [];

  const push = (lines: string[]) => {
    const seg = lines.join('\n');
    const pageEnd = Math.min(
      Math.max(1, totalPages || 1),
      Math.max(1, pageAccum + Math.max(0, Math.ceil(lines.length / linesPerPage) - 1))
    );
    segments.push({ segment: seg, pageStart: pageAccum, pageEnd });
    pageAccum = pageEnd + 1;
  };

  for (const bd of boundaries) {
    const end = Math.min(bd + 1, allLines.length);
    pending.push(...allLines.slice(lastCut, end));
    lastCut = end;
    const joined = pending.join('\n');
    if (joined.trim().length < minCharsPerSeg) continue;
    push(pending);
    pending = [];
  }
  // 收尾：剩余内容
  pending.push(...allLines.slice(lastCut));
  const tail = pending.join('\n');
  if (tail.trim()) {
    if (!segments.length) {
      push(pending);
    } else {
      const last = segments[segments.length - 1];
      last.segment += '\n' + tail;
    }
  }

  return segments;
}

/** v6.23：扫描件 OCR 支持所需的一页渲染结果 */
export interface RenderedPage {
  page: number;
  dataUrl: string;
}

/** v6.23：读取 PDF 总页数（不解析文本，轻量）。
 *  v6.23.2：pdfjs 会 detach 传入的 buffer，这里先克隆再喂，保证调用方的 buffer 不失效。 */
export async function getPdfPageCount(data: ArrayBuffer): Promise<number> {
  const doc = await pdfjsLib.getDocument({ data: data.slice(0) }).promise;
  const n = doc.numPages;
  await doc.destroy();
  return n;
}

/**
 * v6.23：渲染指定页（1 基索引）为离屏 canvas 上的 JPEG data URL（默认 2.2x 缩放）。
 * 注意：pdfjs 会 detach 传入的 ArrayBuffer，因此这里先做一份克隆，
 * 保证调用方持有的 buf 不失效——本函数与 getPdfPageCount 对调用方均为无副作用。
 */
export async function renderPageImages(
  data: ArrayBuffer,
  pageNums: number[],
  scale = 2.2
): Promise<RenderedPage[]> {
  const doc = await pdfjsLib.getDocument({ data: data.slice(0) }).promise;
  const out: RenderedPage[] = [];
  try {
    for (const p of pageNums) {
      if (p < 1 || p > doc.numPages) continue;
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale });
      const cv = document.createElement('canvas');
      cv.width = Math.floor(vp.width);
      cv.height = Math.floor(vp.height);
      const ctx = cv.getContext('2d');
      if (!ctx) throw new Error('浏览器不支持 canvas，无法渲染扫描页');
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const dataUrl = cv.toDataURL('image/jpeg', 0.82);
      out.push({ page: p, dataUrl });
      cv.width = 0;
      cv.height = 0;
    }
  } finally {
    await doc.destroy();
  }
  return out;
}

/** 文本质量诊断结果 */

export interface TextQuality {
  ok: boolean;          // 质量是否可用
  cjkRatio: number;     // 中文字符占比
  latinRatio: number;   // 英文字母占比
  cidCount: number;     // "cid:xxx" 乱码标记数量
  puaCount: number;     // 私有区乱码字符数量
  sample: string;       // 开头 300 字符样本（供用户检查）
  reason: string;       // 质量差时的原因说明
}

/** 快速评估解析文本是否可读（识别扫描件/字体编码异常导致的乱码） */
export function assessTextQuality(text: string): TextQuality {
  const s = (text || '').slice(0, 20000);
  const total = s.length || 1;
  let cjk = 0, latin = 0, pua = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)) cjk++;
    else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) latin++;
    else if (c >= 0xe000 && c <= 0xf8ff) pua++;
  }
  const cidCount = (text.match(/cid:\d+/gi) || []).length;
  const cjkRatio = cjk / total;
  const latinRatio = latin / total;
  const readableRatio = cjkRatio + latinRatio;
  let ok = true;
  let reason = '';
  if (readableRatio < 0.35 || pua / total > 0.05 || cidCount > 50) {
    ok = false;
    reason = `解析文本可读率仅 ${(readableRatio * 100).toFixed(1)}%（中文+英文），私用区乱码 ${pua} 个、cid 乱码 ${cidCount} 个——这份 PDF 很可能是扫描件或使用了特殊字体编码，AI 拿到的是乱码，自然什么都提取不出来。请换文字版 PDF，或先用 OCR 工具转换。`;
  }
  return {
    ok,
    cjkRatio,
    latinRatio,
    cidCount,
    puaCount: pua,
    sample: text.slice(0, 300),
    reason,
  };
}
