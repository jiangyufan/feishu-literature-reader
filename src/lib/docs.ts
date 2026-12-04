// v6.29.0：非 PDF 附件的本地解析（纯 JS，无 Python 依赖）
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const DecompressionStream: any; // 现代浏览器内置，TS 4.7 lib 未收录类型
// 支持格式与解析策略：
// - docx：JSZip 解压读 word/document.xml（Office Open XML），无需 mammoth 依赖
// - doc（旧二进制格式）：浏览器无法可靠解析，需平台 Files API 或提示转换
// - png/jpg/jpeg/webp/gif/bmp：图片直接转 data URL 交视觉模型转录（每张图一次调用）
// - txt/md/csv/log/json/xml/html/htm：直接按 UTF-8 文本读取
// - rtf：剥除 RTF 控制字的轻量文本提取
// - odt：JSZip 解压读 content.xml（OpenDocument）
// 论文相关 .docx（Word 版论文）、.html（期刊网页另存）均覆盖。

/** 根据文件名/扩展名/HTTP MIME 判断附件种类 */
export type DocKind = 'pdf' | 'docx' | 'doc' | 'image' | 'text' | 'rtf' | 'odt' | 'unsupported';

export function detectDocKind(fileName: string, mime: string): DocKind {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (ext === 'doc' || mime === 'application/msword') return 'doc';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext) || mime.startsWith('image/')) return 'image';
  if (ext === 'rtf' || mime === 'application/rtf' || mime === 'text/rtf') return 'rtf';
  if (ext === 'odt' || mime === 'application/vnd.oasis.opendocument.text') return 'odt';
  if (['txt', 'md', 'csv', 'log', 'json', 'xml', 'html', 'htm', 'tsv'].includes(ext) || mime.startsWith('text/')) return 'text';
  return 'unsupported';
}

/** 解析 docx（Office Open XML）：解压读取 word/document.xml，把 <w:p> 当段落、<w:tab>/<w:br> 转换行 */
export async function parseDocx(data: ArrayBuffer): Promise<{ text: string; pages: number }> {
  // JSZip 从 pdf.ts 之外动态加载过，这里用浏览器原生 DecompressionStream（所有现代浏览器支持）
  // docx 是 ZIP 容器，需要定位 word/document.xml 的本地文件头并做 deflate 解压
  const bytes = new Uint8Array(data);
  // 扫描 ZIP 本地文件头签名 PK\x03\x04，找 word/document.xml 条目
  const target = [0x77, 0x6f, 0x72, 0x64, 0x2f, 0x64, 0x6f, 0x63, 0x75, 0x6d, 0x65, 0x6e, 0x74, 0x2e, 0x78, 0x6d, 0x6c]; // "word/document.xml"
  let headerOffset = -1;
  for (let i = 0; i < bytes.length - 30; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      // 读取文件名长度并比对
      const nameLen = bytes[i + 26] | (bytes[i + 27] << 8);
      const extraLen = bytes[i + 28] | (bytes[i + 29] << 8);
      const nameStart = i + 30;
      let match = nameLen === target.length;
      if (match) {
        for (let j = 0; j < nameLen; j++) {
          if (bytes[nameStart + j] !== target[j]) { match = false; break; }
        }
      }
      if (match) { headerOffset = i; break; }
      i = nameStart + nameLen + extraLen - 1; // 跳过该条目文件名
    }
  }
  if (headerOffset < 0) throw new Error('docx 结构异常：未找到 word/document.xml');
  const method = bytes[headerOffset + 8] | (bytes[headerOffset + 9] << 8);
  // 读取压缩后大小（小端 32 位）
  const compSize = bytes[headerOffset + 18] | (bytes[headerOffset + 19] << 8) | (bytes[headerOffset + 20] << 16) | 0;
  const nameLen2 = bytes[headerOffset + 26] | (bytes[headerOffset + 27] << 8);
  const extraLen2 = bytes[headerOffset + 28] | (bytes[headerOffset + 29] << 8);
  const dataStart = headerOffset + 30 + nameLen2 + extraLen2;
  const comp = bytes.slice(dataStart, dataStart + compSize);
  let xmlBytes: Uint8Array;
  if (method === 0) {
    xmlBytes = comp; // stored，未压缩
  } else if (method === 8) {
    // deflate raw → 用 DecompressionStream('deflate-raw') 解压
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([comp]).stream().pipeThrough(ds);
    const out = await new Response(stream).arrayBuffer();
    xmlBytes = new Uint8Array(out);
  } else {
    throw new Error(`docx 使用了不支持的压缩方法 ${method}`);
  }
  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  return { text: docxXmlToText(xml), pages: 1 };
}

/** docx document.xml → 纯文本：段落 <w:p> 转换行，<w:t> 取文字，<w:tab>/<w:br> 转空白 */
function docxXmlToText(xml: string): string {
  const paragraphs = xml.split(/<w:p[ >]/).slice(1);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const end = p.indexOf('</w:p>');
    const body = end >= 0 ? p.slice(0, end) : p;
    let line = '';
    // 按顺序取 <w:t> 内容与 <w:tab>/<w:br>
    const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      if (m[0].startsWith('<w:tab')) line += '\t';
      else if (m[0].startsWith('<w:br')) line += '\n';
      else line += decodeXmlEntities(m[1] ?? '');
    }
    lines.push(line.trimEnd());
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&amp;/g, '&');
}

/** 解析 odt（OpenDocument）：content.xml 中 <text:p>/<text:h> 转段落 */
export async function parseOdt(data: ArrayBuffer): Promise<{ text: string; pages: number }> {
  const bytes = new Uint8Array(data);
  const target = 'content.xml';
  let headerOffset = -1;
  for (let i = 0; i < bytes.length - 30; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      const nameLen = bytes[i + 26] | (bytes[i + 27] << 8);
      const extraLen = bytes[i + 28] | (bytes[i + 29] << 8);
      const nameStart = i + 30;
      let name = '';
      for (let j = 0; j < nameLen; j++) name += String.fromCharCode(bytes[nameStart + j]);
      if (name === target) { headerOffset = i; break; }
      i = nameStart + nameLen + extraLen - 1;
    }
  }
  if (headerOffset < 0) throw new Error('odt 结构异常：未找到 content.xml');
  const method = bytes[headerOffset + 8] | (bytes[headerOffset + 9] << 8);
  const compSize = bytes[headerOffset + 18] | (bytes[headerOffset + 19] << 8) | (bytes[headerOffset + 20] << 16) | 0;
  const nameLen2 = bytes[headerOffset + 26] | (bytes[headerOffset + 27] << 8);
  const extraLen2 = bytes[headerOffset + 28] | (bytes[headerOffset + 29] << 8);
  const dataStart = headerOffset + 30 + nameLen2 + extraLen2;
  const comp = bytes.slice(dataStart, dataStart + (compSize <= 0 ? bytes.length - dataStart : compSize));
  let xmlBytes: Uint8Array;
  if (method === 8) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([comp]).stream().pipeThrough(ds);
    xmlBytes = new Uint8Array(await new Response(stream).arrayBuffer());
  } else {
    xmlBytes = comp;
  }
  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  // <text:p>/<text:h> → 行
  const paragraphs = xml.split(/<text:[ph][ >]/).slice(1);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const end = p.indexOf('</text:p>') >= 0 ? p.indexOf('</text:p>') : p.indexOf('</text:h>');
    const body = end >= 0 ? p.slice(0, end) : p;
    const txt = body.replace(/<[^>]+>/g, '');
    lines.push(decodeXmlEntities(txt).trimEnd());
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), pages: 1 };
}

/** RTF 轻量转文本：剥控制字、保留 {}{} 内文本、处理 \'xx 十六进制（Latin-1 近似）与 \par 换行 */
export function parseRtf(raw: string): string {
  let out = '';
  let i = 0;
  const stack: boolean[] = [];
  while (i < raw.length) {
    const c = raw[i];
    if (c === '\\') {
      const next = raw[i + 1];
      if (next === '\\' || next === '{' || next === '}') { out += next; i += 2; continue; }
      if (next === "'") {
        // \'hh 十六进制字节 → UTF-8 尽力解码：把连续 \' 序列收集后统一处理
        let hex = '';
        let j = i + 2;
        while (j < raw.length - 1 && raw[j] === '\\' && raw[j + 1] === "'") {
          hex += raw.slice(j + 2, j + 4);
          j += 4;
        }
        try {
          const bytes = new Uint8Array(hex.match(/.{2}/g)?.map((h) => parseInt(h, 16)) ?? []);
          out += new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        } catch { /* 忽略解码失败 */ }
        i = j;
        continue;
      }
      if (next === 'par') { out += '\n'; i += 4; continue; }
      if (next === 'tab') { out += '\t'; i += 4; continue; }
      // 其他控制字：吃掉字母与可选数字参数
      i += 2;
      while (i < raw.length && /[a-zA-Z]/.test(raw[i])) i++;
      if (raw[i] === '-') i++;
      while (i < raw.length && /\d/.test(raw[i])) i++;
      if (raw[i] === ' ') i++; // 控制字后的单个空格是分隔符
      continue;
    }
    if (c === '{') { stack.push(true); i++; continue; }
    if (c === '}') { stack.pop(); i++; continue; }
    if (c === '\n' || c === '\r') { i++; continue; }
    out += c;
    i++;
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** HTML 转文本：剥脚本/样式/标签，块级标签转换行 */
export function parseHtmlText(raw: string): string {
  let s = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
  s = s.replace(/<(?:br|\/p|\/div|\/h[1-6]|\/li|\/tr|\/table)\s*[^>]*>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeXmlEntities(s).replace(/&nbsp;/gi, ' ');
  return s.replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

/** 图片 → 视觉模型转录提示：返回 data URL，由调用方走 callVisionOnce */
export function imageToDataUrl(data: ArrayBuffer, mime: string): string {
  const bytes = new Uint8Array(data);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)) as unknown as number[]);
  }
  const safeMime = mime && mime.startsWith('image/') ? mime : 'image/png';
  return `data:${safeMime};base64,${btoa(binary)}`;
}
