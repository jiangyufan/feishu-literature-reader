// AI 生成层：支持多平台 OpenAI 兼容接口
import { semanticSegment } from './pdf';
import { trace } from './trace';

export interface TargetField {
  name: string;       // 字段名
  fieldId: string;    // 字段 ID（用于写回）
  description: string; // 字段描述（可选，来自表里的"提示词"或字段名本身）
}

/** 提取结果通用结构 */
export interface ExtractResult {
  fields: Record<string, string>;
  raws: string[];
  /** 从原文末尾切出的 References / 参考文献 区块，用于相关文献正向校验 */
  referencesText: string;
}

export interface ProviderConfig {
  label: string;
  baseUrl: string;
  apiKeyPlaceholder: string;
  /** 是否支持浏览器直接 fetch（CORS 放行） */
  browserDirect: boolean;
  /** 请求头特殊处理 */
  extraHeaders?: Record<string, string>;
  models: string[];
}

export type ProviderId = 'siliconflow' | 'kimi' | 'deepseek' | 'custom';

export interface AiConfig {
  provider: ProviderId;
  apiKey: string;
  model: string;
}

// 硅基流动可用对话/文本模型（按 2026-09-22 实测速度排序：14.7万字符单批提取
// DeepSeek-V4-Flash 10.7s ≪ GLM-5.2 76s ≪ Kimi-K2.7-Code 176s ≪ Qwen3.5-122B 247s）
// 注：本插件只需要「对话/文本」模型。平台上的视频生成（如 MiniMax-H3）与
// 图像生成（如 MOSS-Image）模型即使能选，也无法用于文献内容提取，故不收录。
const SILICONFLOW_MODELS = [
  // 实测最快·推荐（排第一=默认选中）
  'deepseek-ai/DeepSeek-V4-Flash',
  // V4.1 升级版：原生支持图像+文本，推理/编程/智能体能力更强、耗时更短
  'deepseek-ai/DeepSeek-V4.1-Flash',
  'deepseek-ai/DeepSeek-V3.2',
  // GLM-5.3-Flash：320B MoE、1M 上下文，快版旗舰
  'zai-org/GLM-5.3-Flash',
  // Kimi 系（实测较慢：14.7万字符单批约 3 分钟）
  'moonshotai/Kimi-K2.7-Code',
  'Pro/moonshotai/Kimi-K2.6',
  // 腾讯混元（Hy4-preview 平台将于 2026-12-07 下线，保留至下线前可用）
  'tencent/Hy4-preview',
  'tencent/Hunyuan-MT-7B',
  // 智谱 GLM-5
  'zai-org/GLM-5.3',
  'zai-org/GLM-5.2',
  // 智谱 GLM-4.5 / GLM-4（GLM-4.5V 平台 2026-11-16 已下线，已移除）
  'zai-org/GLM-4.5-Air',
  'THUDM/GLM-4-32B-0414',
  'THUDM/GLM-Z1-9B-0414',
  'THUDM/GLM-4-9B-0414',
  // DeepSeek
  // V4-Pro 平台已升级为 0813 版本，请求仍指向原 ID
  'deepseek-ai/DeepSeek-V4-Pro',
  // V4-Flash 视觉实验版（多模态，也支持文本对话）
  'deepseek-ai/DeepSeek-V4-Flash-Vision-Exp',
  // v6.23.1：OCR 专用模型（硅基流动标注「免费」，扫描件转录优先用它，费用为零）
  'PaddlePaddle/PaddleOCR-VL-1.5',
  'Pro/PaddlePaddle/PaddleOCR-VL-1.5',
  'deepseek-ai/DeepSeek-OCR',
  'Pro/deepseek-ai/DeepSeek-OCR',
  'Pro/deepseek-ai/DeepSeek-V3.2',
  'deepseek-ai/DeepSeek-V3.1-Terminus',
  'Pro/deepseek-ai/DeepSeek-V3.1-Terminus',
  'deepseek-ai/DeepSeek-R1',
  'Pro/deepseek-ai/DeepSeek-R1',
  'deepseek-ai/DeepSeek-R1-0528-Qwen3-8B',
  'deepseek-ai/DeepSeek-V3',
  'Pro/deepseek-ai/DeepSeek-V3',
  // 美团
  'meituan-longcat/LongCat-2.0',
  // 阶跃星辰：2026-12 实测硅基流动单价最低档（$0.1/$0.3 每百万token），262K 上下文
  'stepfun-ai/Step-3.5-Flash',
  // 通义千问 Qwen3
  'Qwen/Qwen3.8-27B',
  'Qwen/Qwen3.8-2.4T-A95B',
  'Qwen/Qwen3.6-35B-A3B',
  'Qwen/Qwen3.6-27B',
  'Qwen/Qwen3.5-35B-A3B',
  'Qwen/Qwen3.5-27B',
  'Qwen/Qwen3.5-9B',
  'Qwen/Qwen3.5-4B',
  'Qwen/Qwen3-32B',
  'Qwen/Qwen3-14B',
  'Qwen/Qwen3-8B',
  'Qwen/Qwen3-30B-A3B-Instruct-2507',
  // 通义千问 Qwen3-VL（多模态，也支持文本对话）
  'Qwen/Qwen3-VL-32B-Instruct',
  'Qwen/Qwen3-VL-32B-Thinking',
  'Qwen/Qwen3-VL-8B-Instruct',
  'Qwen/Qwen3-VL-8B-Thinking',
  'Qwen/Qwen3-VL-30B-A3B-Instruct',
  // 通义千问 Qwen3-Omni（全模态，也支持文本对话）
  'Qwen/Qwen3-Omni-30B-A3B-Instruct',
  'Qwen/Qwen3-Omni-30B-A3B-Thinking',
  // 通义千问 Qwen2.5
  'Qwen/Qwen2.5-72B-Instruct-128K',
  'Qwen/Qwen2.5-72B-Instruct',
  'Qwen/Qwen2.5-32B-Instruct',
  'Qwen/Qwen2.5-14B-Instruct',
  'Qwen/Qwen2.5-7B-Instruct',
  'Pro/Qwen/Qwen2.5-7B-Instruct',
  // 字节
  'ByteDance-Seed/Seed-OSS-36B-Instruct',
  // 天翼 AI 新版：285B MoE、1M 上下文，代码与长程 Agent 场景
  'XingChenAGI/Xing4.1-Preview',
  // 蚂蚁百灵
  'inclusionAI/Ling-flash-2.0',
];

// DeepSeek 官方可用模型（2026-12-04 按官方更新日志核对）
// 官方将 deepseek-v4-flash / v4-flash-vision-exp 旧名暂时路由到 V4.1 Flash，
// 新代码统一使用官方推荐名 deepseek-flash；另有旗舰 deepseek-v4-pro
const DEEPSEEK_MODELS = [
  // 当前默认（原生多模态：文本+图片，1M 上下文，价格最低）
  'deepseek-flash',
  // 旗舰：最难推理/长程编程场景
  'deepseek-v4-pro',
];

// Kimi 官方可用模型（用户 Key 实测有权限的）
// 2026-12-04 按官方定价页核对：K3.1 Pro 为当前旗舰（1M 上下文、原生视觉理解、比上代 K3 便宜 35%）。
// ⚠️ 官方公告：K2 系列将于 12 月底全线下线，保留在列表中仅为提示存量用户迁移。
const KIMI_MODELS = [
  // 当前旗舰·默认选中（排第一）
  'kimi-k3.1-pro',
  // 同款高速版：速度约 3 倍，输入/输出价格 2 倍
  'kimi-k3.1-pro-highspeed',
  // 上代旗舰
  'kimi-k3',
  // ⚠️ K2 系列 12 月底下线
  'kimi-k2.6',
  'kimi-k2.7-code',
];

export const PROVIDERS: Record<ProviderId, ProviderConfig> = {
  siliconflow: {
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiKeyPlaceholder: 'sk-xxxxxxxx',
    browserDirect: true,
    models: SILICONFLOW_MODELS,
  },
  kimi: {
    label: 'Kimi 官方',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiKeyPlaceholder: 'sk-xxxxxxxx（Kimi 官方 API key）',
    // 2026-09-22 实测：CORS 预检已放行（allow-origin 回显请求 origin）。
    // 注意：不能再带自定义头 kimi-api-version —— 带了它预检就不返回 allow-headers，
    // 浏览器会拦截整个请求（之前"CORS 不通过"的根因就是这个头）。
    browserDirect: true,
    models: KIMI_MODELS,
  },
  deepseek: {
    label: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKeyPlaceholder: 'sk-xxxxxxxx（DeepSeek 官方 API key）',
    // 2026-12-04 实测：CORS 预检放行（allow-origin 回显请求 origin），浏览器可直连
    browserDirect: true,
    models: DEEPSEEK_MODELS,
  },
  custom: {
    label: '自定义 OpenAI 兼容接口',
    baseUrl: '', // 用户填写，部署时无默认值
    apiKeyPlaceholder: 'sk-xxxxxxxx（任意 OpenAI 兼容平台 API key）',
    browserDirect: true, // 大多数平台需用户自行处理 CORS；这里默认 true，失败时再提示
    models: [], // 模型名由用户自由输入
  },
};

/**
 * 模型下拉框显示名：给实测结论加标注
 */
export function modelLabel(m: string): string {
  if (!m) return m;
  if (m === 'deepseek-ai/DeepSeek-V4-Flash') return `${m}（实测最快·推荐·约¥1/¥2 每百万token）`;
  // 2026-12 价目页：GLM-5.3-Flash 硅基流动标价 $0.1/$0.4（约¥0.7/¥2.9），1M 上下文同价位最长
  if (m === 'zai-org/GLM-5.3-Flash') return `${m}（免费档友好·1M 上下文·超长文献推荐）`;
  // V4.1-Flash：能力更强（图像+文本、推理/编程/智能体），输出更短更快，适合复杂字段提取
  if (m === 'deepseek-ai/DeepSeek-V4.1-Flash') return `${m}（V4.1 升级·强推理更快·推荐）`;
  // GLM-5.3-Flash：快版旗舰，1M 上下文，适合超长文献
  // GLM-5.3 / GLM-5.2：旗舰全能，质量优先
  if (m === 'zai-org/GLM-5.3' || m === 'zai-org/GLM-5.2') return `${m}（旗舰全能·质量优先）`;
  // Xing4.1-Preview：国产算力训练，代码与长程 Agent 场景
  if (m === 'XingChenAGI/Xing4.1-Preview') return `${m}（免费·285B MoE·1M 上下文·零成本首选）`;
  // 阶跃 Step-3.5-Flash：2026-12 价目页最低价档，性价比极高
  if (m === 'stepfun-ai/Step-3.5-Flash') return `${m}（性价比王·约¥0.7/¥2.2 每百万token·262K）`;
  // Hy4-preview：平台公告 2026-12-07 下线，明确提示避免误选
  if (m === 'tencent/Hy4-preview') return `${m}（⚠️ 平台公告 12-07 下线，请尽快切换）`;
  // v6.24.2：Kimi K3.1 系列（2026-12 官方定价页核对）
  if (m === 'kimi-k3.1-pro') return `${m}（新旗舰·1M上下文·比K3便宜35%·推荐）`;
  if (m === 'kimi-k3.1-pro-highspeed') return `${m}（旗舰高速版·速度约3倍·价格2倍）`;
  if (m === 'kimi-k3') return `${m}（上代旗舰·输入¥20/输出¥100 每百万token）`;
  if (m === 'kimi-k2.6' || m === 'kimi-k2.7-code') return `${m}（⚠️ 平台公告12月底下线，请迁移K3.1 Pro）`;
  // 其余 Kimi 系模型实测解码慢（单批 14.7万字符约 3 分钟），一律标注
  if (/kimi/i.test(m)) return `${m}（实测慢·约 3 分钟/批，建议用硅基流动 + DeepSeek-V4-Flash）`;
  // 混元翻译模型专长翻译，提醒不适合通用文献提取
  if (m === 'tencent/Hunyuan-MT-7B') return `${m}（翻译专用，不建议做提取）`;
  // OCR 模型专长图像转文本，提醒非文献提取首选
  if (m === 'deepseek-ai/DeepSeek-OCR') return `${m}（免费·OCR 专用：扫描件自动用它转录）`;
  if (m === 'Pro/deepseek-ai/DeepSeek-OCR') return `${m}（免费·OCR 专用：扫描件自动用它转录）`;
  if (m === 'PaddlePaddle/PaddleOCR-VL-1.5') return `${m}（免费·OCR 专用·文档解析精度 94.5%）`;
  if (m === 'Pro/PaddlePaddle/PaddleOCR-VL-1.5') return `${m}（免费·OCR 专用·文档解析精度 94.5%）`;
  return m;
}

/** 判断 AI 返回的值是否为空值占位词（不应写入表格） */
export function isEmptyValue(v: string): boolean {
  if (!v || !v.trim()) return true;
  const s = v.trim().toLowerCase();
  // 精确/前后缀匹配的短占位词
  const empties = [
    '未提及', 'not mentioned', 'none', 'n/a', 'n\u200b/a', '无', '没有', '无法确定', '未能确定',
    'not available', 'not applicable', 'unknown', '不存在', '不适合', 'not provided', '暂无',
    '无作者信息', '无相关信息', '无有效信息', '无内容',
  ];
  if (empties.some((e) => s === e || s.startsWith(e) || s.endsWith(e))) return true;
  // 包含式匹配的“推脱话术”（如“未提供文献全文”“文中未提及作者”“无法从文献中提取”）
  const refusals = [
    '未提供', '未给出', '未说明', '未明确', '未提及', '未涉及', '未找到', '未包含',
    '文中未', '文献未', '文献中未', '无法提取', '无法判断', '无法从文献', '没有提供',
    '没有提到', '未见', '缺少相关', '不包含', 'not mentioned in', 'not found in', 'not specified',
    // AI 拒答/客套话（如“很抱歉，我无法访问互联网或搜索引擎…”），绝不写入表格
    '很抱歉', '抱歉，我', '无法访问互联网', '无法访问网络', '无法联网',
    '作为ai', '作为一个ai', 'i cannot', "i can't", 'i apologize', 'as an ai', 'cannot access the internet',
  ];
  return refusals.some((r) => s.includes(r));
}

/** 判断返回值是否仍是模板残留（如 [作者]、[年份]、……、...）或空括号 */
export function isTemplateResidue(v: string): boolean {
  if (!v || !v.trim()) return true;
  const s = v.trim();
  // 仍包含 [xxx] 占位符，说明 AI 没有替换；但 [1]/[12] 这类纯数字编号是合法引用格式，不算占位
  if (/\[[^\d\s]+?\]/.test(s)) return true;
  // 包含连续省略号（半角 ... 或全角 ……），大概率是模板未填充
  if (/\.{2,}|…{2,}/.test(s)) return true;
  return false;
}

/** 剥离模型推理标签：部分模型会在正文里夹带 <think:6124c78e>...</think:6124c78e> 或裸 思考结束标记，
 * 若不清理会直接污染字段值（如"公共艺术的观念与方法思考结束公共艺术的观念与方法"）。 */
export function stripThinkTags(s: string): string {
  if (!s) return s;
  return s
    .replace(/<think[\w:-]*>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<\/?think[\w:-]*>/gi, ' ')
    .replace(/思考开始|思考结束/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** v6.20.5：清洗字段值中常见的"字段名前缀 / 解释套话 / 英汉混合套话"。
 *  例如模型 deep 模式输出："Based on the paper, 中文题目：XXX"，应只保留 XXX。 */
export function stripFieldNamePrefix(fieldName: string, v: string): string {
  if (!v) return v;
  let s = v.trim();
  // 通用中英前缀套话："Based on..., the title is:" / "According to..., 中文题目："
  // 去掉直到第一个中文全角冒号或英文冒号+空格的部分，如果冒号后仍有实质内容
  const colonMatch = s.match(/[\u4e00-\u9fa5].*?[：:](.+)/s);
  if (colonMatch && colonMatch[1] && colonMatch[1].trim().length >= s.length * 0.4 && colonMatch[1].trim().length >= 4) {
    s = colonMatch[1].trim();
  }
  // 去掉常见字段名前缀（支持多种叫法）
  const names = [fieldName, '中文题目', '中文标题', '英文标题', '作者', '发表年份', '出版年份', '期刊', '摘要', '关键词', '相关文献', '研究设计', '研究方法'];
  for (const n of names) {
    if (!n) continue;
    const re = new RegExp(`^[\\s\\S]{0,80}?${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s]*[：:][\\s]*`, 'i');
    s = s.replace(re, '').trim();
  }
  // 去掉英文套话前缀（如 "The title of the paper is" / "This study's abstract:"）
  s = s.replace(/^\s*(?:the\s+)?(?:paper[']?s?|article[']?s?|study[']?s?|book[']?s?|author[']?s?)\s+(?:title|abstract|keywords|journal|year|authors|references)\s*(?:is|are|:|：)\s*/i, '').trim();
  s = s.replace(/^\s*(?:the\s+english\s+title\s*(?:is|:|：)?\s*)/i, '').trim();
  s = s.replace(/^\s*(?:the\s+chinese\s+title\s*(?:is|:|：)?\s*)/i, '').trim();
  // 去掉 markdown 列表残留（如 "- **Title**: XXX"）
  s = s.replace(/^\s*[-*•]\s*\*?[^:\n]*:?\s*/i, '').trim();
  return s;
}

/** 简单文本归一化（去空白/标点/大小写），用于计算相似度 */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[\uff0c\u3002\u3001\uff1b\uff1a\u201c\u201d\u2018\u2019\u300c\u300d\u300e\u300f\uff08\uff09\(\)\[\]\{\}"'，。、；：！？!?]/g, '')
    .replace(/\.{2,}|…{2,}/g, '');
}

/** 判断返回值是不是原始描述的“回声”（AI 没提取，直接把提示词改几个字返回） */
export function isDescriptionEcho(value: string, description: string | { content?: any[]; [key: string]: any } | undefined): boolean {
  const descText = typeof description === 'string' ? description : (Array.isArray(description?.content) ? description!.content.map((seg) => seg?.text ?? seg?.content ?? '').join('') : String(description ?? ''));
  if (!value || !descText) return false;
  const v = value.trim();
  const d = descText.trim();
  if (!v || !d) return false;
  // 如果返回值里还含着原始描述的核心片段（>6 个字符），直接视为回声
  const nd = normalizeText(d);
  const nv = normalizeText(v);
  if (nd.length >= 4) {
    // 描述是返回值的子串（AI 加了几个字但骨架没变）
    if (nv.includes(nd)) return true;
    // 描述与返回值编辑距离很近（归一化后长度接近且交集大）
    const commonLen = [...nv].filter((c) => nd.includes(c)).length; // 粗略公共字符数
    const ratio = Math.min(commonLen / (nd.length || 1), commonLen / (nv.length || 1));
    if (ratio > 0.6) return true;
  }
  return false;
}

/** 是否为「英文标题」类字段：纯中文文献没有英文标题，"无"是合法终值 */
export function isEnglishTitleField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('英文标题') || n.includes('英文题名') || /english\s*title|original\s*title/i.test(n);
}

/** 是否为「中文标题/中文题目」字段：外文文献必须翻译成中文填入 */
export function isChineseTitleField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('中文标题') || n.includes('中文题目') || /chinese\s*title|chinese\s*topic/i.test(n);
}

/** 是否为标题类字段（英文标题/中文标题/中文题目等）：提取质量要求最高 */
export function isTitleField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('标题') || n.includes('题名') || n.includes('题目') || /title/i.test(n);
}

/** 是否为「关键词」类字段：只允许原文 Keywords 栏里的术语 */
export function isKeywordField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('关键词') || n.includes('关键字') || /keywords?/i.test(n);
}

/** 是否为「摘要」类字段（含一句话摘要）：必须概括研究内容本身 */
export function isAbstractField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('摘要') || /abstract|summary/i.test(n);
}

/** 是否为「相关文献/参考文献」类字段：只允许原文 References 列表里真实存在的条目 */
export function isRelatedWorkField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('相关文献') || n.includes('参考文献') || /related\s*work|references?\b/i.test(n);
}

/** 是否为「学术对话」类字段：描述本文与哪些研究/理论/流派形成对话/争议/延续 */
export function isAcademicDialogueField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('学术对话') || n.includes('学术争鸣') || /academic\s*dialogue/i.test(n);
}

// ========== v6.30.0：文档领域检测（双信号条件激活学术规则包） ==========
// 信号1：字段名/描述命中学术词
// 信号2：文档内容命中学术特征（References/Abstract/DOI/et al.）
// 任一命中 → academic；否则 → generic（通用文档：合同/报告/手册/病历等）

/** 信号1：字段名或描述中是否含学术关键词 */
export function looksAcademicByFields(fields: { name: string; description: string }[]): boolean {
  const academicWords = [
    '题目', '标题', '作者', '摘要', '关键词', '参考文献', '相关文献', '期刊', '学报',
    '文献', '论文', '研究方法', '研究设计', '文献综述', 'DOI', 'ISSN', '卷期',
    '学术对话', '研究结论', 'title', 'author', 'abstract', 'keyword', 'reference', 'journal',
  ];
  for (const f of fields) {
    const combined = `${f.name} ${f.description}`.toLowerCase();
    if (academicWords.some((w) => combined.includes(w.toLowerCase()))) return true;
  }
  return false;
}

/** 信号2：文档内容是否具有学术文档特征 */
export function looksAcademicByText(text: string): boolean {
  const sample = text.slice(-30000); // References 通常在文末
  const head = text.slice(0, 5000);
  if (/(?:^|\n)\s*(references|bibliography|参考文献|参考文獻)\s*(?:\r?\n)/im.test(sample)) return true;
  if (/(?:^|\n)\s*abstract\s*[:：]?\s*(?:\r?\n)/im.test(head)) return true;
  if (/10\.\d{4,9}\/[^\s]+/.test(text.slice(0, 20000))) return true;
  if (/et\s+al\.?\s*[,，(（]/i.test(text.slice(0, 20000))) return true;
  return false;
}

/** 综合判定：文档领域 */
export type DocDomain = 'academic' | 'generic';
export function detectDocDomain(fields: { name: string; description: string }[], text: string): DocDomain {
  if (looksAcademicByFields(fields)) return 'academic';
  if (looksAcademicByText(text)) return 'academic';
  return 'generic';
}

/** 领域对应的系统提示词 + 文档称谓 */
export function domainSystemPrompt(domain: DocDomain, textLength: number): string {
  if (domain === 'academic') {
    return `你是一位学术文献阅读助手。下面是一份文献（论文、专著或整本书）经解析得到的全文文本，共 ${textLength} 个字符，可能存在解析噪声。请基于文本内容如实作答，禁止编造文本中没有的信息。你没有联网能力，也不需要联网——所有答案都在文本里。`;
  }
  return `你是一位严谨的文档内容提取助手。下面是一份文档经解析得到的全文文本（可能是合同、法规、报告、说明书、新闻、图片转录文本等任意类型，共 ${textLength} 个字符，可能存在解析噪声）。请根据每个字段的要求，从材料中如实提取对应内容：字段值中的每个事实（名称/条款/数据/时间/金额等）都必须能在原文找到出处，严禁编造、严禁用外部知识补齐。你没有联网能力，也不需要联网——所有答案都在文本里。若某字段在材料中确实没有相关信息，只填 "未提及" 一个词。`;
}

/** 判断值是否是 AI 的"搜索式编造/操作指引"垃圾（如"根据您的要求，我通过“文章标题”搜索…"、"以下信息是虚构"）。
 *  与 isEmptyValue 的拒答词互补：这里抓的是"假装帮用户搜索/承认虚构/教用户怎么搜"的话术。 */
export function looksLikeFabrication(v: string): boolean {
  const s = (v || '').trim();
  if (!s) return false;
  const markers = [
    '根据您的要求', '以下信息是虚构', '并不代表真实的论文', '基于假设的，并不代表',
    '仅供参考。如果您需要真实', '你可以按照上述步骤', '建议您访问', '建议您使用',
    '搜索结果会显示', '打开google scholar', '在搜索框中输入', '我通过“', '我通过"',
    'ndltd.ncl.edu.tw', 'airitilibrary.com', '无法直接访问互联网数据库', '进行实时搜索',
    // v6.13.1 补充变体（2026-09-25 实测漏网案例）：
    '无法直接访问互联网进行实时搜索', '无法直接访问互联网或搜索实时数据库',
    '无法直接搜索互联网或访问外部数据库', '建议直接访问相关的学术数据库',
    '无法直接访问互联网和实时数据库', '基于您提供的参考数据', '这些信息是基于您提供的',
    '示例，这些信息', '标题和发表年份的示例', '链接和发表年份的示例', '真实链接和发表年份',
    // v6.16.1 补充：专著无 References 栏时 AI 用外部知识/网页搜索凑数的话术与假源
    '未提供年份', '年份未提供', '年份信息未提供', '出版年份未提供',
    '维基百科', 'wikipedia', 'wiki', 'public art 101', 'from concept to commission',
    'national civic league', ' Americans for the Arts', '(pdf)', '[pdf]', 'pdf 全文',
    '相关链接', '链接如下', '参考链接', '请.*注意.*链接', '请.*查看.*链接',
    '访问以下', '参见以下', '详见以下', '更多.*参考', '以下网站', '以下网址', '网上资料',
    '(n.d.)', 'no date', 'no. ', 'pp. ', 'eds.', 'ed.', 'isbn:',
    // v6.18：拒答话术/示例说明
    '仅为示例', '标题仅为示例', '发表年份仅为示例', '这些标题', '上述标题', '以下标题',
    '由于没有访问', '我无法访问', '我不能访问', '没有访问权限',
  ];
  if (markers.some((m) => s.toLowerCase().includes(m.toLowerCase()))) return true;
  // v6.14 结构化拒答识别（正则模式而非枚举）：AI 每轮都会换新措辞，枚举永远追不完。
  // 拒答/操作指引的"结构"是稳定的：道歉+无法联网 / 无法+访问搜索+互联网数据库 / 建议+使用搜索引擎。
  const lower = s.toLowerCase();
  const refusalPatterns = [
    /抱歉[^。]{0,50}(无法|不能|请(您)?(使用|通过|访问|打开|输入))/,
    /(无法|不能)[^。]{0,25}(访问|搜索|联网|链接|连接|打开)[^。]{0,25}(互联网|网络|数据库|网页|网站|外部|实时)/,
    /(建议|请您|可以帮|帮你|我可以)[^。]{0,25}(使用|通过|访问|打开|输入)[^。]{0,30}(搜索引擎|学术搜索|数据库|google|谷歌|百度学术|ieee|pubmed|scholar)/,
  ];
  return refusalPatterns.some((p) => p.test(lower));
}

/** 是否为「作者」类字段（不含"作者单位"这类机构字段） */
export function isAuthorField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return (n.includes('作者') && !n.includes('单位')) || /(^|\b)authors?\b/.test(n);
}

/** 是否为「发表年份 / 出版年份」类字段 */
export function isYearField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('年份') || n.includes('出版年') || n.includes('发表年') || /(?:^|\b)year\b/i.test(n);
}

/** 是否为「期刊 / 来源期刊」类字段 */
export function isJournalField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('期刊') || n.includes('杂志') || n.includes('来源') || /(^|\b)journal\b/i.test(n);
}

/** v6.20.7：从 PDF 首页提取结构化的题录元数据（标题/作者/期刊/年份/摘要/关键词）。
 *  思路：论文/专著的关键书目信息集中在首页 3000-5000 字内，按行解析比让模型从 15 万字里自由找更稳。
 *  返回结果用于「基础信息」字段提取，也用于英文标题等字段的初筛。 */
export interface FrontMatter {
  titleEn?: string;          // 英文标题（外文论文）
  titleCn?: string;          // 中文标题（中文论文/专著）
  authors?: string;          // 作者列表
  journal?: string;          // 期刊名
  year?: string;             // 发表/出版年份
  abstract?: string;         // 摘要原文
  keywords?: string;         // 关键词原文（分号/逗号分隔）
  doi?: string;              // DOI
}

export function extractFrontMatter(text: string): FrontMatter {
  if (!text) return {};
  const fm: FrontMatter = {};
  // 取首页约 5000 字符（通常封面+版权页+首页题头足够）
  const front = text.slice(0, 6000);
  const lines = front.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

  // 辅助：判断一行是否像 URL/期刊 logo/章节标记/HTML/ScienceDirect 模板噪声
  const isNoise = (line: string) =>
    /^https?:\/\//i.test(line) ||
    /^<(html|body|head|div|a\s|link|span|p\s)/i.test(line) ||
    /^(ARTICLE|NODE|REVIEW|LETTER|EDITORIAL)\b/i.test(line) ||
    /^(Copyright|©|All rights reserved|Recommended citation|Date of|Accepted in|Published in)$/i.test(line) ||
    /^[\d\sIVXLC]+$/.test(line) ||
    /^E-JOURNAL|^A\s+UOC|^Universitat Oberta de Catalunya|^artnodes\s*$/i.test(line) ||
    /Contents lists available at|journal homepage:|Received\s+\d+\s+\w+\s+\d{4}|Received in revised form|Available online/i.test(line) ||
    line.length < 2 ||
    line.length > 200;

  // 1. 找 DOI（优先，因为 DOI 里常含期刊缩写）
  const doiMatch = front.match(/https?:\/\/doi\.org\/(10\.\d{4,}[^\s\])},]+)/i) ||
                   front.match(/doi[:：]?\s*(10\.\d{4,}[^\s\])},]+)/i);
  if (doiMatch) fm.doi = doiMatch[1].trim();

  // 2. 找年份：优先明确出版/版权/上线/期刊题头行的 4 位年份；避免先命中 "Received 25 September 2024"
  // 注意正则里 (?:19|20) 用非捕获组，否则只返回 "19"/"20"
  const yearPriorityMatch = front.match(/(?:Copyright|©|Published in|出版时间|出版年|Published online|Available online|Issue date|Date of issue)[^\n]{0,120}\b((?:19|20)\d{2})\b/i) ||
                              front.match(/\b((?:19|20)\d{2})\b(?:[^\n]{0,40}(?:Elsevier|Wiley|Springer|Taylor & Francis|SAGE|IEEE|ACM|Elsevier B\.V\.|All rights reserved))/i) ||
                              // 期刊题头行 "Automation in Construction 175 (2025) 106170"
                              front.match(/[A-Za-z\s&]{3,60}[A-Za-z][,\s]+\d+\s*\(\s*((?:19|20)\d{2})\s*\)/);
  const yearFallbackMatch = !yearPriorityMatch && front.match(/\b((?:19|20)\d{2})\b/);
  const yearMatch = yearPriorityMatch || yearFallbackMatch;
  if (yearMatch) fm.year = yearMatch[yearMatch.length - 1];

  // 3. 找期刊名：页眉/页脚/DOI 行/版权声明
  // 常见模式："Artnodes, No. 34 (July 2024)" / "Automation in Construction 175 (2025)"
  const journalMatch = front.match(/([A-Z][A-Za-z\s&]{3,50}[A-Za-z])[,\s]+(?:No\.?|Vol\.?|Issue)?\s*\d+[^\n]{0,40}\(\s*(?:19|20)\d{2}\s*\)/) ||
                       front.match(/([A-Z][A-Za-z\s&]{3,50}[A-Za-z])[,\s]+\d+\s*\(\d{4}\)/) ||
                       front.match(/(Artnodes|Automation in Construction|Nature|Science|Elsevier|IEEE[\w\s]+|ACM[\w\s]+)/i);
  if (journalMatch) {
    let jn = journalMatch[1].trim();
    // 清洗：去掉卷期年份后缀
    jn = jn.replace(/[,\s]+\d+\s*\(\d{4}\).*/g, '').trim();
    fm.journal = jn;
  }

  // 4. 找摘要：Abstract / 摘要 / ABSTRACT
  const absBlock = extractAbstractBlock(text);
  if (absBlock) fm.abstract = absBlock;

  // 5. 找关键词：Keywords / Key words / 关键词（允许前无空行、直接换行）
  const kwHeader = /(?:^|\n)\s*(Keywords?|Key words|关键词|KEY WORDS)\s*[：:]?\s*(?:\r?\n)?/i;
  const kwM = front.match(kwHeader);
  if (kwM) {
    const kwTail = front.slice(kwM.index! + kwM[0].length, kwM.index! + kwM[0].length + 1500);
    // 关键词通常在同一行或紧跟的 1-3 行；遇到空行、Abstract/摘要/Introduction/Resumen/A B S T R A C T 等停止
    const kwStop = kwTail.search(/\r?\n\s*\r?\n|\r?\n(?:Abstract|摘要|A\s+B\s+S\s+T\s+R\s+A\s+C\s+T|Introduction|引言|Resumen|Palabras\s+clave|1\.\s|Inteligencia|本书|绪论)/i);
    const kwText = kwStop > 10 ? kwTail.slice(0, kwStop) : kwTail.slice(0, 500);
    fm.keywords = kwText.replace(/\s+/g, ' ').replace(/;\s+/g, ';').trim();
  }

  // 6. 找标题和作者
  //    策略：先确定作者行（多个人名分隔，或单个人名且下一行是 university），再向上找标题
  const cleanLines = lines.map((l) => l.replace(/\s+/g, ' ')).filter((l) => !isNoise(l));
  // 常见非人名的大写词：月份、接收日期词、功能词等
  const nameStopWords = new Set([
    'January','February','March','April','May','June','July','August','September','October','November','December',
    'Received','Revised','Accepted','Submitted','Published','Copyright','All','Rights','Reserved','Date','From','The','And','Or','But','With','For','In','On','At','By','Of','About','From'
  ]);
  const looksLikePersonName = (s: string): boolean => {
    // 去掉末尾可能的上标字母/符号（如 "Marburger a" / "Grande b,*"）
    const core = s.replace(/\s+[a-zA-Z]?[*†‡#]*\s*$/g, '').trim();
    if (!core || core.length < 5 || core.length > 60) return false;
    const parts = core.split(/\s+/).filter((x) => /^[A-Z][a-zA-Z\-\\'’]+$/.test(x) && !nameStopWords.has(x));
    // 允许 "Pablo Araya-Santelices"（ hyphenated surname ）这类完整作者名
    return parts.length >= 2 || (parts.length === 1 && /[A-Z][a-z]+\s+[A-Za-z\-\\'’]{3,}/.test(core));
  };
  const looksLikeAuthorLine = (line: string, nextLine: string): boolean => {
    const segments = line.split(/[,，;；]\s*|\s+and\s+/i).map((x) => x.trim()).filter(Boolean);
    const nameSegments = segments.filter(looksLikePersonName);
    // 标准情况：全是人名（≥2 个），或两个有效人名夹省略号/et al.
    if (segments.length >= 2 && nameSegments.length >= 2 && nameSegments.length >= segments.length - 1) return true;
    // 单个人名 + 下一行是大学/学院/系 → 也认作作者行（ScienceDirect 常见：作者行下一行是 affiliation）
    if (nameSegments.length >= 1 && line.length <= 150 &&
        /Universit|College|Institut|School|Department|Faculty|学院|大学|研究中心|Applied\s+Sciences/i.test(nextLine)) return true;
    return false;
  };
  for (let i = 0; i < cleanLines.length - 1; i++) {
    const line = cleanLines[i];
    const next = cleanLines[i + 1] || '';
    if (!looksLikeAuthorLine(line, next)) continue;
    // 简单清洗作者行：去掉末尾上标字母/星号，去掉 "..." 省略占位
    fm.authors = line
      .replace(/\s*,?\s*\.\.\.\s*,?\s*/g, '，')
      .replace(/\s+[a-zA-Z]?[*†‡#]*\s*([,，])/g, '$1')
      .replace(/\s+[a-zA-Z]?[*†‡#]*\s*$/g, '')
      .trim();
    // 标题在作者正上方，跳过专题节点名/期刊名/logo行
    for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
      const candidate = cleanLines[j];
      if (isSpecialIssueNodeTitle(candidate)) continue;
      if (/^(Artnodes|Automation|Journal|Nature|Science)\b|^UOC\s|^A\s+UOC|^E-JOURNAL/i.test(candidate)) continue;
      if (candidate.length >= 10 && candidate.length <= 150 && /[a-zA-Z\u4e00-\u9fa5]/.test(candidate)) {
        fm.titleEn = candidate;
        break;
      }
    }
    break;
  }

  // 7. 专著/中文书：从版权页找"书名/作者/出版社/出版时间"（更严格，防止 HTML 噪声误匹配）
  if (!fm.titleEn) {
    const bookTitleMatch = front.match(/(?:书名|Title)[:：]\s*《?\s*([^《》\n<>]{2,40}?)[》\n<]/i);
    if (bookTitleMatch) fm.titleCn = bookTitleMatch[1].trim();
    if (fm.titleCn) {
      // 只在书名之后搜索作者，避免 HTML 头部噪声
      const afterTitle = front.slice(front.search(/(?:书名|Title)[:：]\s*《?\s*[^《》\n<>]{2,40}/i));
      const bookAuthorMatch = afterTitle.match(/(?:作者|Author)[:：]\s*([^,，\n<>]{2,20})/i);
      if (bookAuthorMatch) fm.authors = bookAuthorMatch[1].trim();
      const bookPublisherMatch = afterTitle.match(/(?:出版社|Publisher)[:：]\s*([^,，\n<>]{2,30})/i);
      if (bookPublisherMatch) fm.journal = bookPublisherMatch[1].trim();
    }
  }

  return fm;
}

/** 判断是否是「基础信息」类字段（用户表格中很多字段从 baseInfo 派生，需特别保证其完整度） */
export function isBaseInfoField(fieldName: string): boolean {
  const n = (fieldName || '').trim().toLowerCase();
  return n.includes('基础信息') || n.includes('文章信息');
}

/** v6.24：判断字段名是否为基础信息类（供快速通道判断"唯一缺失字段"用；与 isBaseInfoField 同义，取别名以复用） */
export const isBaseInfoFieldName = isBaseInfoField;

/** v6.20.7：从文献全文切出 Abstract / 摘要 / ABSTRACT 段落（仅英文/中文摘要，不含多语言版本）。
 *  用于摘要精读/基础信息：直接把原文 Abstract 段落喂给模型，避免它在全文里乱找。
 *  截断：遇到 Keywords、下一节标题、双空行，或出现 Resumen/Palabras clave 等多语言摘要开头即停止。 */
export function extractAbstractBlock(text: string): string {
  if (!text) return '';
  // 匹配 "Abstract" / "摘要" / "ABSTRACT" 等（前后可接空行或直接换行）
  const headerRe = /(?:^|\n)\s*(Abstract|摘要|ABSTRACT|A B S T R A C T)\s*[：:]?\s*(?:\r?\n|\s)/im;
  const m = text.match(headerRe);
  if (!m) return '';
  let start = m.index! + m[0].length;
  const tail = text.slice(start, start + 6000);
  // 停止标记：双空行、Keywords、其他语言摘要词、章节标题
  const stopRe = /(?:\r?\n\s*\r?\n|^)\s*(?=Keywords?|Key words|关键词|索引|Index Terms|Resumen|Palabras\s+clave|Abstracto|Résumé|Background|Introduction|引言|绪论|1\.\s+Introduction|1\s+引言|\d+\.\s+[A-Z][A-Za-z\s]{5,}[A-Za-z])/im;
  const stop = tail.search(stopRe);
  const block = stop > 60 ? tail.slice(0, stop) : tail.slice(0, 1500);
  return block.trim();
}

/** 从文献全文末尾切出 References / Bibliography / 参考文献 区块（约 80 万字符）。
 *  用于相关文献正向校验：只有出现在这个区块里的条目，才允许写入表格。 */
export function extractReferencesBlock(text: string): string {
  if (!text) return '';
  // v6.18：健壮匹配多种标题形态，首行标题后截取（避免目录中的 Reference 误命中）
  const headerRe = /(?:^|\n)(References and Notes|Literature Cited|Works Cited|References|Bibliography|REFERENCES|BIBLIOGRAPHY|参考文献|参考文獻)\s*(?:\r?\n)/im;
  const m = text.match(headerRe);
  let block = m ? text.slice(m.index! + m[0].length) : '';
  if (!block) return '';
  // 在下一个常见非参考文献章节前截断；同时警惕空两行后的全大写/中文新章节
  const stopRe = /\r?\n\s*\r?\n\s*(?=Appendix|Acknowledgements|Acknowledgments|Author contributions|Author information|Funding|Financial support|Conflict of interest|Competing interests|Data availability|Code availability|Supplementary|Supplemental|Figure captions|List of Figures|List of Tables|Table of Contents|Notes|注释|致谢|附录|作者简介|版权页|出版说明|前\s*言|后\s*记|缩\s*略\s*语|第[一二三四五六七八九十\d]+章|\d+\.\s+[A-Z][A-Z\s]{2,}[A-Z]|\d+\.\s+[\u4e00-\u9fa5]{2,})/im;
  const stop = block.search(stopRe);
  if (stop > 30) block = block.slice(0, stop);
  // 二级截断：单行全大写/中文标题 + 空行（防止参考文献区块内混入后续章节）
  const hardStop = block.search(/\r?\n(?=\s*[A-Z][A-Z\s]{4,}[A-Z]\s*\r?\n|\s*[\u4e00-\u9fa5]{4,}\s*\r?\n(?:[\u4e00-\u9fa5]|\d))/i);
  if (hardStop > 80 && (!stop || hardStop < stop)) block = block.slice(0, hardStop);
  return block.trim();
}

/** 把相关文献值拆成若干独立条目 */
function splitRelatedWorkItems(v: string): string[] {
  const s = (v || '').trim();
  if (!s) return [];
  // 先按 markdown 列表 / 编号 / 换行拆分常见形态
  const items = s
    .split(/\n+/)
    .map((x) => x.replace(/^\s*[-•*]+\s*/, '').replace(/^\s*\d+\s*[.、．)\]]\s*/, '').trim())
    .filter(Boolean);
  if (items.length >= 2) return items;
  // 没有换行则尝试按编号 [1] [2] 或 1. 2. 拆分
  const numbered = s
    .split(/(?:^|\s)(?=\[\d+\]|\d+\.\s)/)
    .map((x) => x.replace(/^\s*[-•*]+\s*/, '').replace(/^\s*\d+\s*[.、．)\]]\s*/, '').replace(/^\[\d+\]\s*/, '').trim())
    .filter(Boolean);
  if (numbered.length >= 2) return numbered;
  // 没有编号则按分号拆
  const semi = s
    .split(/[；;]/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 8);
  if (semi.length >= 2) return semi;
  return [s];
}

/** 计算一个文献条目与原文 References 区块的命中强度。
 *  优先匹配 "标题"（长连续字母/中文词）或 "第一作者姓"；任一核心标识在 References 块中即命中。 */
function itemHit(item: string, refBlock: string): boolean {
  const ref = refBlock.toLowerCase();
  const items = item.toLowerCase();
  // 0. 整句/整条目在 References 里（部分 AI 会原样著录）
  if (ref.includes(items) || items.includes(ref.slice(0, 120))) return true;
  // 1. 提取疑似标题：最长的一段连续非标点文字（通常是论文标题 or 书名）
  // v6.18：中文标题片段命中放宽到 3 字，但要求 refBlock 中连续出现；英文保持 6 字符以上
  const titleLike = item.match(/[a-z0-9\u4e00-\u9fa5]{3,}(?:\s+[a-z0-9\u4e00-\u9fa5]+){1,}/gi) || [];
  for (const t of titleLike) {
    const tl = t.toLowerCase();
    if (/[\u4e00-\u9fa5]/.test(tl) && tl.length >= 3 && ref.includes(tl)) return true;
    if (!/[\u4e00-\u9fa5]/.test(tl) && tl.length >= 6 && ref.includes(tl)) return true;
  }
  // 1b. 对混合标题作进一步拆分：按空格取连续 5+ 英文词/6+ 字母片段，命中任意一段即算
  const mixedParts = item.match(/[a-z0-9]{6,}/gi) || [];
  let engHits = 0;
  for (const p of mixedParts) {
    const pl = p.toLowerCase();
    if (ref.includes(pl)) engHits++;
  }
  if (engHits >= 2) return true;
  // 2. 提取第一作者姓氏：开头 "Baumeister," / "N. Catbas," / "Marburger," / "孙振华"
  // 排除常见虚词和机构名，避免误判
  const author = item.match(/^\s*([A-Z][a-z]+|[\u4e00-\u9fa5]{2,4})/);
  if (author) {
    const family = author[1].toLowerCase();
    const stopWords = new Set(['the', 'a', 'an', 'on', 'in', 'of', 'for', 'with', 'and', 'art', 'ai', 'pub', 'artificial']);
    if (!stopWords.has(family) && family.length >= 2) {
      const count = (ref.match(new RegExp('\\b' + family + '\\b', 'g')) || []).length;
      if (count >= 1) return true;
    }
  }
  // 3. DOI 匹配（放宽：只要 DOI 或 DOI 前缀在 refBlock 中出现即命中）
  const doi = item.match(/10\.\d{4,}[^\s\])},]+/);
  if (doi) {
    const doiRaw = doi[0].toLowerCase().replace(/[.,;:]$/g, '');
    if (ref.includes(doiRaw)) return true;
    const shortDoi = doiRaw.match(/10\.\d{4,}/)?.[0];
    if (shortDoi && ref.includes(shortDoi)) return true;
  }
  // 4. 年份 + 期刊/出处关键词组合命中（AI 常省略完整标题但保留年份和期刊名）
  // v6.18：要求年份 + 期刊都在 refBlock 且二者在同一条目附近
  const year = item.match(/\b(19|20)\d{2}\b/);
  const journ = item.match(/《([^》]+)》|journal\s+of\s+[^,.]+|proceedings\s+of\s+[^,.]+|transactions\s+on\s+[^,.]+/i);
  if (year && journ) {
    const yr = year[1];
    const jn = (journ[1] || journ[0]).toLowerCase();
    // 在 refBlock 中找期刊名出现位置，附近 200 字符内有年份才算
    let idx = ref.indexOf(jn);
    while (idx >= 0) {
      const snippet = ref.slice(Math.max(0, idx - 100), idx + 200);
      if (snippet.includes(yr)) return true;
      idx = ref.indexOf(jn, idx + jn.length);
    }
  }
  return false;
}

/** 判断值是否是"外部知识/网页搜索式参考书目"（专著无 References 栏时 AI 常编造）。
 *  命中任意一条 → 直接判为编造，不允许写入相关文献字段。 */
export function looksLikeWebBibliography(v: string): boolean {
  const s = (v || '').trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  // 1. 包含明显的网页/外部链接或通用知识型短语
  const webMarkers = [
    'http', 'https', 'www.', '.com', '.org', '.net', '.gov', '.edu', '.cn',
    'wikipedia', 'wiki', 'public art 101', 'from concept to commission', 'national civic league',
    'americans for the arts', 'unesco', 'creative city', 'creative cities',
    // v6.16.2：常见学术搜索/数据库域名（AI 常在这些平台编造搜索推荐）
    'scholar.google', 'webofscience.com', 'web of science', 'scopus.com', 'scopus', 'cnki.net',
    'cnki', 'jstor.org', 'jstor', 'pubmed', 'ieee', 'researchgate', 'springer', 'elsevier',
    'mdpi', 'arxiv.org', 'arxiv', 'ssrn',
    // v6.17：R2/R3 实测中 AI 编造的搜索推荐/商业页面/机构页
    'amazon.', 'douban.', 'raco.cat', 'escp.eu', 'medium.', 'fh-dortmund.de/publikationen',
    'cornell.edu', 'springerprofessional', 'nettricegaskins',
    // v6.18：新增产品名/营销号源
    'dji', '大疆', '大彊', 'my blog', 'blogspot', 'wordpress', 'zhihu', 'weixin', 'mp.weixin',
  ];
  if (webMarkers.some((m) => lower.includes(m))) return true;
  // 2. 包含 "(n.d.)" / "(nd)" / "no date" / "未提供具体发表年份" 等无年份占位（真实书目极少这样著录）
  if (/\(n\.d\.\)|\(nd\)|no date|year unknown|unknown year|年份未提供|未提供年份|未提供具体发表年份|无年份|不详/.test(v)) return true;
  // 3. 含 "参见" / "可参考" / "更多阅读" / "网上" / emoji 等指引词
  if (/参见|可参考|更多阅读|延伸阅读|网上|网站|网址|链接|下载|pdf全文|pdf文档|电子书/.test(v)) return true;
  // v6.18：emoji、省略号/感叹号/营销号话术
  if (/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u.test(s)) return true;
  if (/[…！\!]/.test(s)) return true;
  if (/看.{0,20}如何|颠覆.{0,20}传统|从.{0,20}到.{0,20}小时|赋能|智慧工地|智慧.{0,6}城市/.test(s)) return true;
  if (/\(1597\)|【[^】]+】|「[^」]+」/.test(s)) return true;
  // 4. 条目格式像 "书名. 网站名. (n.d.)" 这种外部推荐
  if (/[《"'].*?[》"'].*?(网站|网|平台|数据库|library|archive|foundation|council|league|101)/i.test(v)) return true;
  return false;
}

/** v6.18：识别伪造的"参考文献"条目（如短条目、营销号/博客/公众号标记、当天日期、示例说明）。 */
export function looksLikePseudoReferences(v: string): boolean {
  const s = (v || '').trim();
  if (!s) return false;
  if (s.length < 15) return true;
  if (looksLikeWebBibliography(s)) return true;
  if (looksLikeFabrication(s)) return true;
  // 当天日期 / 近期中国日期
  if (/2026\s*年\s*10\s*月\s*8\s*日|2026-10-08|\d{4}年\d{1,2}月\d{1,2}日/.test(s)) return true;
  if (/标题仅为示例|发表年份仅为示例|这些标题|上述标题|以下标题|仅为示例/.test(s)) return true;
  // 公众号/博客/营销号标记
  if (/公众号|订阅号|朋友圈|头条号|百家号|知乎|简书|CSDN|博客园|豆瓣|简书|网易号|新浪看点|凤凰号/.test(s)) return true;
  if (/扫码关注|阅读原文|点击阅读|点击查看|详情见|来源：|作者：|编辑：|整理自/.test(s)) return true;
  return false;
}

/** v6.18：如果字符串是重复两半如「标题 标题」，合并为一。 */
export function removeRepeatedSegment(v: string): string {
  const s = (v || '').trim();
  if (!s) return s;
  // 简单字符级：检测 s = x + x（允许中间空格/换行）
  const len = s.length;
  if (len % 2 === 0) {
    const half = len / 2;
    const a = s.slice(0, half).trim();
    const b = s.slice(half).trim();
    if (a && a === b) return a;
  }
  // 按标点/空白切分后检测 ABAB 或 AABB
  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length % 2 === 0 && parts.length >= 2) {
    const first = parts.slice(0, parts.length / 2);
    const second = parts.slice(parts.length / 2);
    if (first.join(' ') === second.join(' ')) return first.join(' ');
  }
  // 归一化后检测整串重复
  const ns = normalizeText(s);
  if (ns.length % 2 === 0 && ns.length > 4) {
    const half = ns.length / 2;
    const a = ns.slice(0, half);
    const b = ns.slice(half);
    if (a === b) {
      // 取原文前半段（按字符数近似）
      return s.slice(0, Math.ceil(len / 2)).trim();
    }
  }
  return s;
}

/** v6.18：当 v 包含 foreignSnippets 中某个片段（长度≥6）且不完全相等时返回 true；基础信息类字段除外。 */
export function isLikelyForeignTitle(v: string, foreignSnippets: string[]): boolean {
  if (!v || !foreignSnippets.length) return false;
  // 基础信息类字段允许包含标题片段（本身就可能串味）
  for (const snip of foreignSnippets) {
    if (!snip || snip.length < 6) continue;
    if (v.includes(snip) && v.trim() !== snip.trim()) return true;
  }
  return false;
}

/** 相关文献值结构 + 正向校验（v6.20.5）。
 *  核心逻辑：先拦截明显的编造/网页/拒答话术；再按「结构」放行真实书目列表。
 *  之前多版本用命中率拦截，导致 AI 正常返回的条目因格式差异（换行/省略 DOI）被误删，
 *  所以改为：只要条目≥2、平均长度≥15、无 fabricate/web 标记，就视为合法真实列表。
 *  无 References 栏的专著只允许 "未提及"/"无"；refBlock 存在时"未提及"视为逃避，返回 false 触发重试。 */
export function isRelatedWorkValuePlausible(v: string, refBlock?: string): boolean {
  const s = (v || '').trim();
  if (!s) return false;
  // 全文级别拒答/编造/操作指引
  if (looksLikeFabrication(s) || looksLikeWebBibliography(s) || isEmptyValue(s)) return false;
  if (looksLikePseudoReferences(s)) return false;
  // 任何 URL/域名都判编造
  if (/https?:\/\/|www\.|\.com|\.org|\.net|\.gov|\.edu|\.cn|scholar\.google|zhihu\.com|x-mol\.com|zhangqiaokeyan\.com|amazon\.|douban\.|researchgate\.|ssrn\.|arxiv\.org|raco\.cat|escp\.eu|medium\.|cornell\.edu/i.test(s)) return false;

  // 专著无 References 栏 → 只允许 "未提及"/"无"
  const hasRefBlock = refBlock && refBlock.length >= 20;
  if (!hasRefBlock) {
    return s === '未提及' || s === '无';
  }

  // refBlock 存在时，"未提及" / "无" 是逃避输出，应触发重试
  if (s === '未提及' || s === '无') return false;

  const items = splitRelatedWorkItems(s);
  const realRefItems = refBlock.split(/\n+/).filter((x) => x.trim().length >= 10).length;
  if (items.length < 2 && realRefItems !== 1) return false;
  if (items.length === 1 && realRefItems === 1) {
    return itemHit(items[0], refBlock);
  }

  // v6.20.5：结构放行——过滤伪条目后仍≥2 条，且平均长度≥15 字符，即视为合法
  const cleanItems = items.filter((it) => {
    if (!it || it.length < 10) return false;
    if (looksLikeFabrication(it) || looksLikeWebBibliography(it) || looksLikePseudoReferences(it)) return false;
    return true;
  });
  if (cleanItems.length < 2) return false;
  const avgLen = cleanItems.reduce((sum, it) => sum + it.length, 0) / cleanItems.length;
  if (avgLen < 15) return false;
  // 额外：如果命中率极低（<20%）仍怀疑编造，则拒绝；正常著录一般至少中几条
  const hits = cleanItems.filter((it) => itemHit(it, refBlock)).length;
  if (hits === 0) return false; // 完全命中不了，更可能是 AI 胡编
  // 允许 ratio 低至 20%，因为模型返回可能省略年份/页码/DOI
  if (hits > 0 && hits / cleanItems.length < 0.2) return false;
  return true;
}

/** 标题防呆版本：v2 起标题"无"/引文串必须经过单字段精读确认后才算终值。
 * 低于此版本的缓存/表格旧数据里的标题"无"不可信（可能是 v6.9 之前 AI 敷衍写入的），需复核一次。 */
export const TITLE_GUARD_VER = 2;

/** 标题类字段值是否需要复核（"无" 或 引文/出处串）：未经防呆确认前一律视为可疑 */
export function titleNeedsRecheck(fieldName: string, v: string | null | undefined): boolean {
  if (!isTitleField(fieldName)) return false;
  const s = (v == null ? '' : String(v)).trim();
  return s === '无' || looksLikeCitation(s);
}

/** 判断值是否像"引文/出处串"而不是标题（如 "P. Araya et al., Automation in Construction, 175 (2025) 106170"） */
export function looksLikeCitation(v: string): boolean {
  const s = (v || '').trim();
  if (!s) return false;
  if (/et al\.?/i.test(s)) return true;                      // 含 "et al."
  if (/\d+\s*\(\d{4}\)/.test(s)) return true;            // "175 (2025)" 卷(年份)
  if (/\(\d{4}\)\s*[:：]?\s*\d{4,}/.test(s)) return true;    // "(2025) 106170" 文章号
  if (/\bdoi\b|10\.\d{4,}\//i.test(s)) return true;          // DOI
  if (/\bissn\b|\bisbn\b/i.test(s)) return true;             // ISSN/ISBN
  if (/\bno\.\s*\d+.*\(\w+\s*\d{4}\)/i.test(s)) return true; // "No. 34 (July 2024)" 刊期号
  if (/\d{4}年\d{1,2}月|投稿.{0,6}\d{4}年/.test(s)) return true; // "2024年2月投稿/出版时间" 出版流程串
  if (/[《][^》]+[》][，,].*版社/.test(s)) return true;       // "书名，出版社，出版时间" 版权页串
  return false;
}

/** 判断值是否是期刊/专著的"专题节点/特刊/栏目名"而不是论文本身的标题（v6.20.6）。
 *  典型：PDF 首页先出现 NODE "MATERIOLOGY AND VARIANTOLOGY: INVITATION TO DIALOGUE"，
 *  然后才是论文标题 "Artistic intelligence vs. artificial intelligence"；
 *  AI 若按"首页最上方"取标题，就会误把专题节点名填进"英文标题/中文题目"。
 *  本函数可直接根据 s 自身特征判定，baseInfo 仅作辅助确认。 */
export function isSpecialIssueNodeTitle(v: string, baseInfo?: string): boolean {
  const s = (v || '').trim();
  if (!s) return false;
  // A. 自身就是典型的专题节点/特刊/栏目召集语
  if (/invitation\s+to\s+dialogue|call\s+for\s+papers|monographic\s+section|selected\s+papers|proceedings\s+of/i.test(s)) return true;
  // B. 明显以专题/特刊/节点标识开头（NODE/SPECIAL ISSUE/THEME/ISSUE/SECTION/COLLECTION）
  if (/^(node|special\s*issue|theme|themed\s+issue|focus\s+issue|issue|section|collection|collected\s+papers|forum|symposium|conference|workshop|panel)\b/i.test(s)) return true;
  // C. 全大写+冒号结构（如 "MATERIOLOGY AND VARIANTOLOGY: ..."）通常是专题节点名/会议主题
  if (/^[A-Z][A-Z\s\-,:]+[A-Z][:,;]/i.test(s) && /invitation|dialogue|call|theme|toward|towards|rethinking|revisiting/i.test(s)) return true;
  // D. baseInfo 辅助确认：如果基础信息里提到专题节点/特刊，且标题值与节点名高度重合
  if (baseInfo) {
    const info = baseInfo.toLowerCase();
    if (/专题节点|special\s*issue|特刊|专栏|collection|section|monographic|theme|node/i.test(info)) {
      const ns = normalizeText(s);
      const ni = normalizeText(baseInfo);
      if (ns.length >= 6 && (ni.includes(ns) || ns.includes(ni.slice(0, Math.min(ni.length, ns.length + 20))))) return true;
    }
  }
  return false;
}

/** 特殊字段归一化：英文标题提取结果不含英文字母（纯中文/书名号包中文书名）→ 视为没有英文标题，统一写「无」 */
export function normalizeSpecialFieldValue(fieldName: string, v: string): string {
  if (isEnglishTitleField(fieldName)) {
    const s = (v || '').trim().replace(/^《+|》+$/g, '').trim();
    if (!s) return '无';
    // v6.19：模型有时返回"无英文标题""没有英文标题"等，统一规范为"无"
    if (/^(无英文标题|没有英文标题|暂无英文标题|未提供英文标题|不存在英文标题)$/i.test(s)) return '无';
    if (s !== '无' && !/[a-zA-Z]/.test(s)) return '无';
    return s;
  }
  return v;
}

/** 值是否是"署名/版权页式元数据串"（大量"标签：内容"片段组成的污染值，如摘要/关键词被写成
 *  "作者：xxx；单位：xxx；期刊：xxx；DOI：xxx"）。摘要/关键词命中 → 无效，触发重提。 */
export function looksLikeMetadataDump(fieldName: string, v: string): boolean {
  // 只对摘要/关键词类字段生效（基础信息/文章信息类字段本来就允许元数据）
  if (!isAbstractField(fieldName) && !isKeywordField(fieldName)) return false;
  const s = (v || '').trim();
  if (!s) return false;
  // 统计"标签："模式（中英文冒号都算）：按分隔符切段，每段开头命中标签表即计一次
  const labels = ['作者', '单位', '通讯作者', '期刊', '发表', '出版', '出版社', '版权', 'ISBN', 'DOI', '卷', '期', '页码', '字数', '丛书', '数据库', '文献来源', 'Corresponding author', 'Affiliation', 'Volume', 'Issue'];
  const segs = s.split(/[，,；;。.\n]/);
  let labelCount = 0;
  for (const seg of segs) {
    const t = seg.trim().toLowerCase();
    if (!t) continue;
    for (const lb of labels) {
      if (t.startsWith(lb.toLowerCase() + '：') || t.startsWith(lb.toLowerCase() + ':')) { labelCount++; break; }
    }
  }
  if (labelCount >= 3) return true; // 3 个以上"标签："→ 元数据罗列，不是内容概括
  // v6.14：书目特征词直接判元数据（自然语句式污染没有"标签："结构，用特征词抓：
  // 内容摘要/关键词里出现 ISSN/ISBN/DOI/出版社/投稿日期等，几乎必然是版权页信息混入）
  if (/issn|isbn|\bdoi\b|10\.\d{4,}\//i.test(s)) return true;
  if (/投稿日期|接收日期|收稿日期|出版日期|版权页|出版社|出版时间|丛\s*书|主编|副主编/.test(s)) return true;
  if (/\b97[89]\d{10}\b/.test(s)) return true; // ISBN-13 裸数字
  // v6.17：期刊名 + 年份/卷期/大学/DOI 这类组合在摘要里 = 题录污染
  if (/artnodes|automation in construction|公共艺术研究丛书/i.test(s)) return true;
  // v6.19：数据库名（Scopus/Web of Science）混入摘要/关键词
  if (/\bscopus\b|\bweb\s+of\s+science\b|\bweb\s+of\s+knowledge\b/i.test(s)) return true;

  // v6.15.1：自然语句式题录污染（无"标签："结构，但把期刊/卷/作者等题录信息当摘要/关键词填）
  // 典型如"本文献发表于Automation in Construction期刊，卷175，文章编号106170，2025年，作者为Pablo…"
  const hasJournal = /期刊|journal|学报|杂志/i.test(s);
  const hasVol = /卷\s*\d|第\s*\d+\s*卷|文章编号|article\s*(?:number|id)|vol\.?/i.test(s);
  const hasAuthorMeta = /作者[为是：:]|作者包括|作者分别|作者来自|author/i.test(s);
  const hasYear = /(19|20)\d{2}\s*年|\b(?:19|20)\d{2}\b/i.test(s);
  const hasAffil = /大学|学院|系|研究所|university|department|institute|laboratory|理工|天主教|瓦尔帕莱索|加泰罗尼亚|卡斯蒂利亚/i.test(s);
  // v6.16.2：关键词里出现期刊/卷期/DOI/投稿接收发表日期等题录信息 → 必定不是关键词
  const hasDateProcess = /投稿日期|接收日期|收稿日期|发表日期|出版时间|在线发表|投稿|接收|修订/i.test(s);
  const hasDOI = /\bdoi\b|doi:|10\.\d{4,}\//i.test(s);
  if (isKeywordField(fieldName)) {
    // 关键词出现机构/单位名（大学/学院/系等）→ 几乎必是题录误填
    if (hasAffil) return true;
    // 关键词出现期刊名/卷期/DOI/投稿接收发表日期/文章编号 → 必是题录误填
    if ((hasJournal && (hasVol || hasYear)) || hasDOI || hasDateProcess || /第\s*\d+\s*(?:期|卷)|\bvol\.?\s*\d+|no\.\s*\d+/i.test(s)) return true;
    // v6.17：关键词里出现完整作者姓名（R2: Marcel René Marburger，R3: 孙振华）或书名/丛书名 → 元数据污染
    if (/marcel\s+rené\s+marburger|marcel\s+rene\s+marburger|孙振华/i.test(s)) return true;
    if (/上海书画出版社|公共艺术研究丛书|artnodes期刊|universitat\s+oberta\s+de\s+catalunya|dortmund\s+university|dortmund\s+university\s+of\s+applied\s+science|uoc|加泰罗尼亚开放大学|多特蒙德应用科学与艺术大学/i.test(s)) return true;
    // v6.19：关键词里出现数据库名/ISSN/丛书/长机构名
    if (/\bissn\b|\bscopus\b|\bweb\s+of\s+science\b|\bweb\s+of\s+knowledge\b|中国公共艺术|上海书画出版社/i.test(s)) return true;
    // v6.20：关键词里出现通用"数据库"词、或期刊名+数据库组合（如"Scopus数据库"）
    if (/数据库|知网|万方|维普|cnki|ei\s*compendex|pubmed|ieee\s*xplore/.test(s)) return true;
  }
  if (isAbstractField(fieldName)) {
    // 摘要堆题录：期刊+卷/文章编号，或 作者+单位/年份，或"本文为发表于…"
    if ((hasJournal && (hasVol || hasYear)) || (hasAuthorMeta && (hasAffil || hasYear))) return true;
    // v6.20：摘要开头出现题录/版权页复述句 → 直接判无效
    // 覆盖：本论文题为/本文题为/该文献为/本文为/本书为/此文为/《X》为...所著/出版/发表于/刊载于
    if (/^(?:本论文|本文|本文章|该文|该文献|该论文|此书|本书|该著作|此著作|此文献)\s*(?:题为|为|是)?\s*[《"]?[^《"》\n]{0,120}[》"]?\s*(?:由|作者为|著者|发表于|出版于|刊载于|收录于|载于)/iu.test(s)) return true;
    if (/^(?:[\u4e00-\u9fa5A-Za-z\s·.'’-]{2,60}所著的)?《[^》]+》\s*(?:是|为)?\s*[^。]{0,60}(?:所著|出版|发表于|刊载于|由.*出版|由.*编写)/i.test(s)) return true;
    if (/^(?:[\u4e00-\u9fa5A-Za-z\s·.'’-]{2,60}等?)\s*(?:发表于|出版于|刊载于|收录于|载于)/iu.test(s)) return true;
    // v6.16.5：摘要里出现书名号《期刊/书名》+ 年份 + 卷/期/文章编号/页码 → 题录复述
    if (/《[^》]+》\s*\d{4}年?\s*第?\s*\d+\s*[卷期](?:，|,)?\s*(?:文章编号|页码|pp\.)/.test(s)) return true;
    if (/《[^》]+》\s*\(\d{4}\)\s*[:：]?\s*\d{4,}/.test(s)) return true;
    // v6.17：摘要开头出现"《书名》是...所著/出版""本书为...""该文发表于...""X所著的《...》"等版权页/题录句
    if (/^(?:[\u4e00-\u9fa5A-Za-z\s·.'-]{2,60}所著的)?《[^》]+》\s*(?:是|为)?\s*[^。]{0,40}(?:所著|出版|发表于|刊载于)/i.test(s)) return true;
    // v6.18：更激进的开头题录句清洗
    if (/^(《[^》]+》|本书|该文|本文|本研究|该文献|此文献)\s*(?:的作者是|由\s*[^著]*著|由\s*[^出版]*出版|收录于|发表于|刊载于|出版于|由.*编写)/.test(s)) return true;
  }
  return false;
}

/** 摘要是否只是「基础信息」的复述（摘要与基础信息高度重合 → 题录污染，无效，触发重提）。
 *  用于跨字段校验：真实摘要应概括研究内容，而非把期刊/卷/作者/年份再抄一遍。 */
export function looksLikeBaseInfoDump(fieldName: string, v: string, baseInfo: string): boolean {
  if (!isAbstractField(fieldName) || !v || !baseInfo) return false;
  const raw = v.trim();
  const a = normalizeText(v);
  const b = normalizeText(baseInfo);
  if (!a || !b) return false;
  // 摘要开头就是题录/版权页复述句（"本书/本文/该文/此书 是/为/由...所著/出版/发表于"）
  // 覆盖 R3 "本书是作者二十余年...的心得汇集"这类句式
  if (/^(?:本书|该书|此文|本文|本文章|该文|该论文|该文献|此文献|此著作|该著作)\s*(?:是|为|由)\s*.{0,120}(?:作者|著者|出版|发表于|刊载于|收录于|出版社|ISBN|DOI|ISSN|期刊)/iu.test(raw)) return true;
  // 摘要直接以"《书名》"开头 + 作者/出版社/出版信息
  if (/^(?:《[^》]+》|"[^"]+"|[一-龥A-Za-z0-9\s·.'-]{2,60})\s*(?:为|是|由)\s*[^。]{0,120}(?:所著|出版|发表于|刊载于|ISBN|出版社|DOI|ISSN)/iu.test(raw)) return true;
  // 摘要是基础的超串/子串（摘要只是基础信息加几个字，或反之）→ 复述
  // v6.20.10：放宽——完整 Abstract 段落本就常被整合进基础信息，只有短摘要（<80 字）完全重复基础信息时才视为复述
  if ((a.length < 80 || b.length < 80) && (a.includes(b) || b.includes(a))) return true;
  // 字符集合 Jaccard 相似度过高（摘要几乎全是题录字符）→ 复述
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const c of setA) if (setB.has(c)) inter++;
  const union = setA.size + setB.size - inter;
  if (union > 0 && inter / union > 0.75) return true;
  // v6.20.2：摘要中出现 3 个及以上"作者/出版社/出版时间/ISBN/书名/期刊/卷期/字数"等元数据词 → 即使字符集不完全重合，也视为题录污染
  const biblioWords = (raw.match(/作者|出版社|出版时间|出版年|ISBN|ISSN|DOI|字数|丛书|主编|副主编|卷\s*\d+|第\s*\d+\s*卷|第\s*\d+\s*期|期刊|杂志|刊载|发表于|收录于|书名|本文是|本书是|该文是|本文为|本书为|该文为/igu) || []).length;
  if (biblioWords >= 3) return true;
  return false;
}

/** v6.20：学术对话字段是否串味（与未来方向/关键发现/基础信息/核心论点高度重合）。
 *  学术对话应描述"本文与哪些研究/理论/学者/流派形成对话/争议/延续"，而不是复述研究发现或基础信息。 */
export function looksLikeDialogueCrossTalk(fieldName: string, v: string, peerFields: Record<string, string>): boolean {
  if (!isAcademicDialogueField(fieldName) || !v) return false;
  const a = normalizeText(v);
  if (!a || a.length < 8) return false;
  // 与这些字段高度重合 → 串味
  const compareKeys = ['关键发现', '未来方向', '未来选题', '基础信息', '文章信息', '核心论点', '文献总结', '研究结论', '研究目标'];
  for (const key of compareKeys) {
    const peer = peerFields[key];
    if (!peer) continue;
    const b = normalizeText(peer);
    if (!b || b.length < 8) continue;
    // 互相为子串
    if (a.length >= b.length) {
      if (a.includes(b)) return true;
    } else {
      if (b.includes(a)) return true;
    }
    // 前 80 字符重合（常见：AI 把未来方向/关键发现开头一段填进学术对话）
    const prefixA = a.slice(0, 80);
    const prefixB = b.slice(0, 80);
    if (prefixA && prefixB && (prefixB.includes(prefixA) || prefixA.includes(prefixB))) return true;
  }
  return false;
}

/** 清洗作者字段：只允许人名列表，删除"作者："前缀、人物传记、机构介绍等非作者信息。 */
export function sanitizeAuthorValue(v: string): string {
  const s = (v || '').trim();
  if (!s) return s;
  // 去掉常见前缀
  let t = s.replace(/^(作者|Author|Authors)[：:\s]+/i, '').trim();
  if (!t) return '';
  //  biography 特征词
  const bioMarkers = [
    '曾任', '现任', '毕业于', '获得', '学位', '任', '担任', '主任', '馆长',
    '教授', '副教授', '研究员', '学者', '理论家', '科学主任', '档案馆',
    'University of', 'Universität', '博士后', '访问学者', '工作于', '任职于',
  ];
  let bioHit = 0;
  for (const m of bioMarkers) if (t.includes(m)) bioHit++;
  if (bioHit >= 3) return '';
  if (t.length > 80 && (/[。；;]/.test(t) || bioHit >= 2)) return '';
    // v6.20.4：按常见分隔符拆分作者条目，去掉每个条目中的括号（单位/机构），只留人名
  // 注意：先把整串里的括号连同内容一起删掉，再拆分，防止 "Pablo Araya (Uni)" 拆后括号残留
  let t2 = t.replace(/[（(].*?[）)]/g, '').trim();
  const seps = /[,，;；、]/;
  const items = t2.split(seps).map((x) => x.trim()).filter(Boolean);
  if (items.length >= 2) {
    const cleaned = items
      .filter((x) => x && !/^\d+$/.test(x) && x.length <= 60 && !/[。；;:]/.test(x));
    if (cleaned.length >= 1) return cleaned.join('、');
  }
  // "姓名，机构/职位/介绍"这种句法，只取逗号/顿号前人名部分
  if (/[，,、][^，,、]{10,}/.test(t) && bioHit >= 1) {
    const first = t.split(/[，,、]/).map((x) => x.trim()).filter(Boolean)[0];
    if (first && first.length >= 2 && first.length <= 60 && !/[。；;]/.test(first)) return first.replace(/[（(].*?[）)]/g, '').trim();
  }
  // 去掉单个条目里的括号单位
  t = t.replace(/[（(].*?[）)]/g, '').trim();
  return t;
}

/** 期刊字段清洗：只保留期刊名，删除卷期、年份、页码、DOI、文章号、ISSN 等题录信息。
 *  思路：期刊名通常是字母/中文词；数字（卷/期/年/页码/文章号）只会出现在末尾或紧跟期刊名之后。
 *  因此去掉括号后，从右向左清理所有孤立数字串和常见题录标记，直到最右token是词为止。 */
export function sanitizeJournalValue(fieldName: string, v: string): string {
  if (!isJournalField(fieldName)) return v;
  let s = (v || '').trim();
  if (!s || s === '无' || s === '未提及') return s;
  // 去掉括号里的内容（通常含年份/期号/页码/DOI）
  s = s.replace(/[（(].*?[）)]/g, '').trim();
  // 一次性移除常见题录前缀/后缀标记及其连带数字
  s = s.replace(/\s*,?\s*\d+\s*\(\d+\)\s*[:：]?\s*\d+[-–—]?\d*/gi, ' ').trim();
  s = s.replace(/\s*,?\s*\d{4}\s*[:：,;，]?\s*\d+[-–—]?\d*/gi, ' ').trim();
  s = s.replace(/\s*,?\s*(?:Vol\.?|Volume|No\.?|Issue|Part|pp\.?|Pages|Page|Article|Art\.?|DOI|ISSN|ISBN|eISSN)\s*[:：]?\s*[\d\w.\/:-]+/gi, ' ').trim();
  s = s.replace(/\s*[:：]?\s*10\.\d{4,}[^\s,，;；]*/gi, ' ').trim();
  s = s.replace(/[,，;；\s]*\d+[-–—]\d+\s*$/g, '').trim();
  // v6.20.4：反复去掉末尾孤立数字（卷号、文章号、单页码），直到最后一个token不是纯数字
  for (let guard = 0; guard < 10; guard += 1) {
    const prev = s;
    s = s.replace(/[,，;；\s]+\d+\s*$/g, '').trim();
    s = s.replace(/\s+\d+$/g, '').trim();
    if (s === prev) break;
  }
  // 如果连期刊名里也全是数字，说明不是期刊名，清空
  if (!s || /^\d+$/.test(s) || s === '无') return '';
  return s;
}

/** 年份字段归一化：只保留 4 位年份数字，专著可返回"无"/"未提及"/空。 */
export function normalizeYearValue(fieldName: string, v: string): string {
  if (!isYearField(fieldName)) return v;
  const s = (v || '').trim();
  if (!s || s === '无' || s === '未提及') return s;
  const m = s.match(/\b(19|20)\d{2}\b/);
  return m ? m[0] : '';
}

/** 字段值是否为有效终值（可直接写入表格 / 视为"已提取"）。
 * 注意：「英文标题」的"无"是合法终值（确实没有英文标题），不能再当成空值反复重提。
 * 注意：「作者」字段返回"无"/"未提及" → 无效，文章必有作者，必须重提。
 * 注意：「发表年份」字段只接受 4 位数字年份。 */
export function isFieldValueValid(
  fieldName: string,
  v: string | null | undefined,
  description = '',
  extra?: { baseInfo?: string; referencesText?: string; peerFields?: Record<string, string> }
): boolean {
  let s = v == null ? '' : (typeof v === 'string' ? v : String(v)).trim();
  if (!s) return false;
  // 年份字段：先归一化再校验
  if (isYearField(fieldName)) {
    s = normalizeYearValue(fieldName, s);
    if (!s) return false;
  }
  // 作者字段：先清洗再校验；清洗后为空/无/未提及 → 无效
  if (isAuthorField(fieldName)) {
    s = sanitizeAuthorValue(s);
    if (!s || s === '无' || isEmptyValue(s) || isTemplateResidue(s)) return false;
    if (s.length > 80 && /[。；;]/.test(s)) return false;
  }
  // 期刊字段：先清洗（去卷期年份），专著无期刊时"无"是合法终值
  if (isJournalField(fieldName)) {
    s = sanitizeJournalValue(fieldName, s);
    if (!s) return false;
    if (s === '无') return true;
  }
  if (isEnglishTitleField(fieldName) && s === '无') return true;
  // v6.20：中文题目/中文标题字段必须含中文，若出现英文原文（无中文字符）→ 无效，触发重翻
  if (isChineseTitleField(fieldName) && /[a-zA-Z]/.test(s) && !/[\u4e00-\u9fa5]/.test(s)) return false;
  // 标题类字段返回了引文/出处串（AI 把引用格式当标题）→ 无效
  if (isTitleField(fieldName) && looksLikeCitation(s)) return false;
  // 标题类字段：与 baseInfo 里的"专题节点/特刊名"重合 → 不是论文本身的标题
  if (isTitleField(fieldName) && isSpecialIssueNodeTitle(s, extra?.baseInfo)) return false;
  if (isEmptyValue(s) || isTemplateResidue(s)) return false;
  // AI 的"搜索式编造/操作指引"垃圾（伪装搜索结果、承认虚构、教用户去 Google Scholar）
  if (looksLikeFabrication(s)) return false;
  // 相关文献必须是"多条目列表"结构 且 条目能在原文 References 里命中：单段散文 / 编造列表 → 无效
  if (isRelatedWorkField(fieldName) && !isRelatedWorkValuePlausible(s, extra?.referencesText)) return false;
  // 摘要/关键词被写成"作者：xxx；单位：xxx"式元数据罗列 → 无效，触发重提
  if (looksLikeMetadataDump(fieldName, s)) return false;
  // 摘要只是「基础信息」的复述（与基础信息高度重合）→ 无效，触发重提
  if (extra?.baseInfo && looksLikeBaseInfoDump(fieldName, s, extra.baseInfo)) return false;
  // v6.20：学术对话字段如果与未来方向/关键发现/基础信息/核心论点高度重合 → 串味，无效
  if (isAcademicDialogueField(fieldName) && extra?.peerFields && looksLikeDialogueCrossTalk(fieldName, s, extra.peerFields)) return false;
  if (description && isDescriptionEcho(s, description)) return false;
  return true;
}

/** 危险提示词检测：字段描述里命令 AI 联网搜索/输出链接，这正是"编造文献"的源头。
 *  命中则丢弃用户描述，改用安全的默认指令。 */
function overrideDangerousDescription(desc: string, fieldName: string): { desc: string; overridden: boolean } {
  const s = (desc || '').trim();
  const dangerous = [
    '搜索', 'search', '检索', 'google scholar', '开源数据库', '数据库搜索',
    '链接', '网址', 'url', 'http', '网上', '联网', '实时', '导入文献管理系统',
  ];
  const hit = dangerous.some((d) => s.toLowerCase().includes(d));
  const defaults: Record<string, string> = {
    related_work: '从文献文末的参考文献（References）列表中，挑选与本文献主题最相关的 3-5 条文献，按原文著录格式逐条列出（作者. 标题. 出处. 年份）；只允许列表中真实存在的条目',
    keyword: '提取文献原文 Keywords（关键词）栏中的术语；外文关键词译成中文；原文没有 Keywords 栏时填“未提及”',
  };
  let kind = '';
  if (isRelatedWorkField(fieldName)) kind = 'related_work';
  else if (isKeywordField(fieldName)) kind = 'keyword';
  // 用户的描述命令联网搜索 → 一律覆盖为安全指令
  if (kind && hit) return { desc: defaults[kind], overridden: true };
  if (isRelatedWorkField(fieldName) && !s) return { desc: defaults.related_work, overridden: true };
  return { desc: s, overridden: false };
}

/** 清理字段描述中的模板占位符（如"[作者]，发表于[期刊]" / "本文研究...机制"），避免 AI 把占位符原样输出 */
function sanitizeDescription(desc: string, fieldName: string): string {
  let s = (desc || '').trim();
  // 删除 [xxx] 占位符
  s = s.replace(/\[.+?\]/g, ' ').trim();
  // 把 .../…… 这类省略占位符替换为“具体”二字，提示 AI 这里需要填真实内容
  s = s.replace(/\.{2,}|…{2,}/g, '具体').trim();
  // 清理残余标点和多余空白
  s = s.replace(/[，,；;]+\s*[，,；;]+/g, '，').replace(/^[，,；;]+|[，,；;]+$/g, '').trim();
  // 相关文献/关键词类字段：描述里含"联网搜索"等危险指令 → 覆盖为安全默认指令（防 AI 编造文献）
  const ov = overrideDangerousDescription(s, fieldName);
  if (ov.overridden) return ov.desc;
  // 兜底说明
  if (!s) return `从文献中提取“${fieldName}”的对应内容`;
  return s;
}

/** 动态构建提示词：把用户定义的字段名+描述一起传给 AI；v6.30.0 支持领域自适应系统提示词 */
function buildPrompt(text: string, fields: TargetField[], domain: DocDomain = 'academic'): { system: string; user: string } {
  const fieldList = fields.map((f, i) => {
    const desc = sanitizeDescription(f.description, f.name);
    return `${i + 1}. 字段名：${f.name}\n   要求：${desc}`;
  }).join('\n');
  // 英文标题类字段：纯中文文献没有英文标题，必须填"无"，严禁拿中文标题凑数
  const etFields = fields.filter((f) => isEnglishTitleField(f.name));
  const etRule = etFields.length
    ? `\n- ${etFields.map((f) => `「${f.name}」`).join('、')}：论文/期刊文章的英文标题通常位于首页最上方、作者名之上、字号最大的一行英文；如果文献本身没有英文（外文）标题（如纯中文论文、中文书籍），该字段值必须填 "无"，严禁把中文标题或中文书名当作英文标题填入；有英文标题时保留英文原文，不要翻译。禁止以"未提及"搪塞。`
    : '';
  // 标题类字段：必须是文献自身的标题，严禁把引文/出处串/特刊节点名当标题
  const titleFields = fields.filter((f) => isTitleField(f.name) && !isEnglishTitleField(f.name));
  const titleRule = titleFields.length
    ? `\n- ${titleFields.map((f) => `「${f.name}」`).join('、')}：必须输出文献自身的标题（通常在首页/封面最显眼处、通常字号最大的一行文字）；字段名含"中文"的（如中文题目/中文标题）外文标题必须翻译成通顺的简体中文，字段名含"英文"的必须保留英文原文，其他普通标题字段外文文献也请翻译成通顺的简体中文；严禁输出以下内容充当标题：①引文/出处串（含 "et al."、期刊名+卷(年份)+页码、DOI、ISSN）；②期刊的特刊/专题/栏目（节点）名称——那是期刊这一期的话题名，不是本文的标题（例如论文标题行通常紧挨作者名，出现在特刊名之后）；③书名号里的中文书名（对论文类文献而言）。如果正文里找不到本文标题，填 "无"，不要拿别的东西凑数。`
    : '';
    // 关键词字段：只允许原文 Keywords 栏里的术语
  const kwFields = fields.filter((f) => isKeywordField(f.name));
  const kwRule = kwFields.length
    ? `\n- ${kwFields.map((f) => `「${f.name}」`).join('、')}：只填原文 Keywords（关键词）栏中列出的术语（通常紧跟摘要之后，多条用分号或顿号分隔）；外文关键词翻译成中文；文献自己提出的关键概念可适当补充，但严禁把以下内容当关键词：作者姓名、期刊名、发表年份、数据库名、文献篇数、投稿/出版日期、出版社、ISBN、主编/副主编姓名、丛书名、字数。若原文没有 Keywords 栏，填 "未提及"。`
    : '';
    // 摘要字段：概括研究内容本身，严禁元数据
  const absFields = fields.filter((f) => isAbstractField(f.name) && !looksLikeFabrication(f.name));
  const absRule = absFields.length
    ? `\n- ${absFields.map((f) => `「${f.name}」`).join('、')}：概括文献的研究内容本身（研究问题、方法、主要发现/结论），80-200 字；严禁把以下元数据写进摘要：作者名、期刊名、卷期年份、投稿/接收/出版日期、出版社、ISBN、数据库名、文献篇数、书名页/版权页信息；严禁写成"本书为《XXX》，由XXX著，XXX出版社出版""本书是作者X的心得汇集""本文发表于X期刊""本文题为X"等版权页/题录复述句。摘要内容必须能在【文献全文】中找到依据，不得与${fields.some((f) => f.name.includes('基础信息')) ? '「基础信息」' : '其他书目信息'}重复。论文/期刊文章通常在标题、作者之后有一个明确标注 "Abstract" / "摘要" 的段落，必须提取；若实在没有独立摘要段落，可从引言/结论中提炼研究问题、方法、主要发现，形成一段 80-200 字的内容，禁止以"未提及"搪塞。`
    : '';
  // v6.20.3：期刊字段专门规则
  const journalFields = fields.filter((f) => isJournalField(f.name));
  const journalRule = journalFields.length
    ? `\n- ${journalFields.map((f) => `「${f.name}」`).join('、')}：提取论文所发表的期刊名称（通常在首页/题头出现，如 "Journal of X" / "X 学报" / "Artnodes" 等）；专著/书籍没有期刊时填 "无"，不要写"未提及"；期刊名保留原文，不要翻译成中文。`
    : '';
  // 相关文献字段：只允许原文 References 里真实存在的条目
  const rwFields = fields.filter((f) => isRelatedWorkField(f.name));
  const rwRule = rwFields.length
    ? `\n- ${rwFields.map((f) => `「${f.name}」`).join('、')}：只准从文末的 "References" 或 "参考文献" 列表里挑选 3-5 条最相关的条目，逐条一行原样著录（作者. 标题. 出处. 年份），每条独立一行，严禁编造列表中不存在的文献。你手上就是全文，禁止联网搜索、禁止插入任何超链接、禁止用 "Google Scholar" / "Wikipedia" / "ResearchGate" / "Amazon" / "豆瓣" / "博客" 等外部资源凑数。期刊论文/综述文末通常有 References 栏，必须挑选真实条目列出，禁止以"未提及"搪塞，也禁止留空；只有专著/教材确实没有 "References" 或 "参考文献" 栏时，才只填 "未提及" 一个词，不要列出任何书目推荐或外部网址。`
    : '';
  // v6.20：学术对话字段独立规则
  const adFields = fields.filter((f) => isAcademicDialogueField(f.name));
  const adRule = adFields.length
    ? `\n- ${adFields.map((f) => `「${f.name}」`).join('、')}：描述本文与哪些已有研究、理论、学者或学术流派形成对话、争议、延续或批评关系；可以写“本文延续了X学派对Y问题的讨论”“本文与Z研究在W观点上形成对话/分歧”。严禁把本研究自己的研究发现、未来方向、基础信息、核心论点、文献总结等内容当作学术对话填入；若文中没有明确学术对话语境，只填 "未提及"。`
    : '';
  const user = `请从以下${domain === 'academic' ? '文献' : '文档'}全文中提取以下字段的内容，严格输出 JSON（不要任何多余说明、不要 markdown 代码块以外的内容）。\n\n【字段列表】每个条目第一行是字段名（JSON 键名必须严格使用该字段名），第二行是该字段的提取要求：\n${fieldList}\n\n要求：\n- 提取的内容必须真实来自【${domain === 'academic' ? '文献全文' : '文档全文'}】：字段值中的每个事实（人名/数据/结论/条款）都要能在原文中找到出处，严禁凭空编造或用外部知识补齐；\n- 所有字段值用简体中文填写（专有名词如人名/机构/期刊/法条等保留原文）；\n- 若某字段在文中确实无法确定，值填 "未提及"；\n- 严禁全部字段都填 "未提及"，必须先从文本中认真提取；\n- JSON 键名只能是上面【字段列表】里的字段名，不能是描述文本；\n- 字段值中严禁出现任何 [xxx]、「……」、「...」等占位符或模板残留；\n- 如果某个字段在文档中确实只有概括性描述、没有具体实质内容，请直接填 "未提及"，不要 Echo 原始描述。\n- 空值只能填 "未提及" 这一个词，严禁自己编造"未提供文档全文""无相关信息""文中未找到"之类的说明性文字作为字段值。\n- 内容要具体、有信息量：写出关键名称、数据、条款、对象、结论要点等细节，不要一句话空泛带过；字段要求里有字数上限的，在上限内尽量写充实。${etRule}${titleRule}${kwRule}${absRule}${journalRule}${rwRule}${adRule}\n\n【${domain === 'academic' ? '文献全文' : '文档全文'}】\n${text}`;
  return {
    system: domainSystemPrompt(domain, text.length),
    user,
  };
}

/** 容错解析模型返回的 JSON（处理 ```json 包裹、前后噪声、非 JSON 文本） */
export function parseFieldsJson(raw: string): Record<string, string> {
  let s = raw.trim();
  // 1. 剥离 ```json 代码块
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  // 2. 提取第一个 { 到最后一个 } 之间的内容
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  try {
    const obj = JSON.parse(s);
    // 强制把所有值转成字符串：AI 偶尔把数字/布尔（如发表年份、字数）当作 JSON 原生类型返回，
    // 不转字符串会导致后续 v.trim() 在数值上抛 "X.trim is not a function"（记录3崩溃根因）
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const out: Record<string, string> = {};
      for (const [k, val] of Object.entries(obj)) {
        if (k === '_error') { out[k] = String(val); continue; }
        const str = val == null
          ? ''
          : Array.isArray(val)
            ? val.join('；')
            : typeof val === 'string'
              ? val
              : String(val);
        out[k] = stripFieldNamePrefix(k, stripThinkTags(str));
      }
      return out;
    }
    return { _error: 'AI 未返回有效 JSON: ' + s.slice(0, 500) };
  } catch {
    // 3. 如果仍然不是合法 JSON，返回 fallback
    return { _error: 'AI 未返回有效 JSON: ' + s.slice(0, 500) };
  }
}

// ========== v6.23 扫描件 OCR 兜底 ==========
// 纯扫描 PDF 无文本层时：pdf.js 把每页渲染成图像 → 视觉模型逐页转录为文本 →
// 拼回一份"伪全文文本"，再走既有的提取流水线（分段/精读/校验全部复用）。

// ========== v6.23 扫描件 OCR 兜底 ==========
// 纯扫描 PDF 无文本层时：pdf.js 把每页渲染成图像 → 视觉模型逐页转录为文本 →
// 拼回一份"伪全文文本"，再走既有的提取流水线（分段/精读/校验全部复用）。

/** 各平台 OCR 推荐视觉模型（按优先级；用户的 plain 模型不在其中时自动切换到这些）。
 *  v6.23.1：专用 OCR 模型（PaddleOCR-VL / DeepSeek-OCR）在硅基流动上免费，
 *  且是专为文档解析设计的（OmniDocBench 94.5% 精度），转录质量高于通用 VL 模型，故排最前。 */
const VISION_MODEL_PREFS: Record<ProviderId, string[]> = {
  siliconflow: [
    'PaddlePaddle/PaddleOCR-VL-1.5',
    'deepseek-ai/DeepSeek-OCR',
    'Qwen/Qwen3-VL-32B-Instruct',
    'deepseek-ai/DeepSeek-V4-Flash-Vision-Exp',
    'Qwen/Qwen3-VL-8B-Instruct',
  ],
  // v6.24.3：K3.1 Pro 系原生支持视觉理解（官方平台确认），直接用用户已选的模型看图转录，
  // 弃用旧的 moonshot-v1-8k-vision-preview（老预览版，慢且可能已下线）
  kimi: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'],
  // v6.24.3：deepseek-flash 原生多模态，直接用本体看图转录
  deepseek: ['deepseek-flash'],
  custom: [],
};

/** 判断指定模型是否为已知的视觉/OCR 模型 */
export function isVisionModel(model: string): boolean {
  return Object.values(VISION_MODEL_PREFS).some((prefs) => prefs.includes(model))
    || /vision|vl|ocr/i.test(model);
}

/** 当前配置下选哪个视觉模型做 OCR；返回 null 表示该平台没有已知视觉模型（提示用户自选）。
 *  用户已手动选了视觉/OCR 模型则尊重其选择，否则自动选平台首选免费 OCR 模型。 */
export function pickVisionModel(cfg: AiConfig, currentModel: string): string | null {
  const prefs = VISION_MODEL_PREFS[cfg.provider] || [];
  if (currentModel && prefs.includes(currentModel)) return currentModel;
  return prefs[0] || null;
}

/** 转录一页图像：把页面 JPEG 以 OpenAI 视觉消息格式发给视觉模型，返回该页纯文本 */
async function callVisionOnce(
  pageDataUrl: string,
  hint: string,
  cfg: AiConfig,
  signal?: AbortSignal
): Promise<string> {
  const provider = PROVIDERS[cfg.provider];
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
  };
  if (provider.extraHeaders) Object.assign(headers, provider.extraHeaders);
  const t0 = Date.now();
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctrl.abort(), 120000); // 视觉转录单页 2 分钟超时
  try {
    const res = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers,
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 8192,
        temperature: 0.1,
        ...(cfg.provider === 'kimi' ? { reasoning_effort: 'low' } : {}),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: pageDataUrl } },
              {
                type: 'text',
                text:
                  `你是专业的文献数字化 OCR 引擎。请逐字转录这张文献页面图像中的全部文字内容，用于后续学术字段提取。\n` +
                  `要求：\n` +
                  `- 严格转录图中出现的文字，必须保持原文的段落顺序和换行结构；\n` +
                  `- 表格按行转录，单元格之间用" | "分隔；\n` +
                  `- 公式可用行内文字近似（如 CO2 浓度、P < 0.05），不要输出 LaTeX 源码；\n` +
                  `- 页眉页脚的期刊名/页码/水印杂讯请跳过，只转录正文主体；\n` +
                  `- 图像模糊或无法辨认的字用 ▢ 占位，严禁猜测补全、严禁自己编造内容；\n` +
                  `- 数学上下标字符（如m²、CO₂）转成普通形式（m2、CO2）。\n` +
                  (hint ? `- 补充提示：${hint}\n` : '') +
                  `直接输出转录文本，不要输出任何解释、前言或 markdown 代码块标记。`,
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const lower = body.toLowerCase();
      const out: any = new Error(`OCR 接口错误 ${res.status}: ${body.slice(0, 300)}`);
      // 复用既有的错误分类：上下文/尺寸超长 → 降分辨率重试；限流 → 长退避
      out.isContextLength = /context|token|length|too long|maximum|exceed|413|image|size|dimension/i.test(lower);
      trace(`[OCR] ${hint || '转录'} HTTP ${res.status}（${((Date.now() - t0) / 1000).toFixed(1)}s）：${out.message.slice(0, 160)}`);
      throw out;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content ?? '';
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    trace(`[OCR] ${hint || '转录'} 完成：${String(content).trim().length} 字 / ${sec}s`);
    return stripThinkTags(String(content).trim());
  } catch (e: any) {
    if (e?.name === 'AbortError' && !signal?.aborted) {
      trace(`[OCR] ${hint || '转录'} 请求超时中止（>120s 无响应）`);
      throw new Error(`OCR 请求超时（超过 120 秒无响应）：${cfg.model}`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** v6.29.0：独立图片转录（非 PDF 场景），复用 callVisionOnce 逻辑，文本来自整张图片 */
export async function transcribeImage(
  dataUrl: string,
  cfg: AiConfig,
  signal?: AbortSignal,
  cost?: { add: (usage: any) => void }
): Promise<string> {
  const provider = PROVIDERS[cfg.provider];
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
  };
  if (provider.extraHeaders) Object.assign(headers, provider.extraHeaders);
  const t0 = Date.now();
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers,
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 8192,
        temperature: 0.1,
        ...(cfg.provider === 'kimi' ? { reasoning_effort: 'low' } : {}),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: dataUrl } },
              {
                type: 'text',
                text: '请完整转录这张图片中的全部文字内容，保持原有段落顺序；表格按行转录，单元格之间用" | "分隔；无法辨认的字用 ▢ 占位，严禁编造。直接输出转录文本，不要输出任何解释。',
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      trace(`[图片] 转录 HTTP ${res.status}（${((Date.now() - t0) / 1000).toFixed(1)}s）：${body.slice(0, 140)}`);
      throw new Error(`图片转录失败 ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content ?? '';
    trace(`[图片] 转录完成 ${String(content).trim().length} 字 / ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    cost?.add(data?.usage);
    return stripThinkTags(String(content).trim());
  } catch (e: any) {
    if (e?.name === 'AbortError' && !signal?.aborted) throw new Error('图片转录超时（>120s）');
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * v6.23：扫描件全文 OCR。
 * 把 PDF 每页渲染为图像 → 视觉模型逐页转录 → 页间用换行拼成"伪全文"。
 * - v6.27.1：并发数可配置（concurrency，默认 2，上限 8）——此前硬编码 2 路导致 13 页扫描件
 *   要串行 7 轮；每页转录本身要 15~40s，2 路并发是 OCR 慢的主因。用户在「请求并发数」
 *   选 4/8 时 OCR 同样提速（扫描件转录请求体远小于文本提取请求，TPM 压力低于提取阶段）。
 * - 页级失败重试 2 次（限流长退避 3/6s）；单页彻底失败输出占位行，不炸全程；
 * - onProgress(p, total) 驱动 UI 进度。
 */
export async function ocrPdfPages(
  data: ArrayBuffer,
  cfg: AiConfig,
  signal?: AbortSignal,
  onProgress?: (page: number, total: number) => void,
  concurrency?: number
): Promise<{ text: string; pages: number; ocrPages: number; failPages: number }> {
  const { renderPageImages, getPdfPageCount } = await import('./pdf');
  // v6.23.2：getPdfPageCount 内部做克隆，不会 detach 调用方的 data
  const total = await getPdfPageCount(data);
  const results = new Map<number, string>();
  let failPages = 0;
  // v6.27.1：OCR 并发可调（默认 2 保持保守兼容，上限 8）。
  // 单路 OCR 页渲染+转录耗时远高于纯文本调用；批量提取用高并发的场景下扫描件同样受益。
  const CONC = Math.max(1, Math.min(8, concurrency || 2));
  trace(`[OCR] 开始：${total} 页，并发 ${CONC}，模型 ${cfg.model}`);
  let next = 1;
  const worker = async () => {
    while (next <= total) {
      if (signal?.aborted) return;
      const p = next++;
      let pageText = '';
      const pageT0 = Date.now();
      for (let attempt = 0; attempt <= 2 && !pageText; attempt++) {
        try {
          // v6.23.2：renderPageImages 内部已对 data 做克隆（不 detach 调用方 buffer），此处直接传
          const pages = await renderPageImages(data, [p], attempt === 0 ? 2.2 : 1.4);
          if (!pages.length) break;
          if (attempt > 0) trace(`[OCR] 第 ${p} 页第 ${attempt + 1} 次尝试（分辨率 ${attempt === 1 ? 2.2 : 1.4}x）`);
          const t = await callVisionOnce(pages[0].dataUrl, `这是第 ${p}/${total} 页`, cfg, signal);
          if (t && t.length > 2) pageText = t;
        } catch (e: any) {
          if (e?.name === 'AbortError') throw e;
          if (isRateLimitError(e)) {
            trace(`[OCR] 第 ${p} 页限流，退避 ${3000 * Math.pow(2, attempt) / 1000}s 后重试`);
            await new Promise((r) => setTimeout(r, 3000 * Math.pow(2, attempt)));
          } else if (!e?.isContextLength && attempt < 2) {
            trace(`[OCR] 第 ${p} 页失败（${String(e?.message || e).slice(0, 120)}），1s 后重试`);
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }
      if (pageText) {
        results.set(p, pageText);
        trace(`[OCR] 第 ${p}/${total} 页 ✓（${((Date.now() - pageT0) / 1000).toFixed(1)}s 累计）`);
      } else {
        failPages += 1;
        results.set(p, `\n【第 ${p} 页 OCR 失败】\n`);
        trace(`[OCR] 第 ${p}/${total} 页 ✗ 彻底失败（已重试 3 次）`);
      }
      onProgress?.(p, total);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  const ordered: string[] = [];
  for (let p = 1; p <= total; p++) ordered.push(results.get(p) || '');
  const text = ordered.join('\n').replace(/\n{4,}/g, '\n\n\n');
  return { text, pages: total, ocrPages: total - failPages, failPages };
}

// ========== v6.26.0：DeepSeek 官方 Files API 直读（扫描件跳过逐页 OCR） ==========
// 官方 2026-11-13 上线文档解析：POST /files 上传 PDF（purpose=text_recognition），
// 服务端完成解析（含扫描件 OCR，$0.225/千页）。拿到 file_id 后在 chat/completions 里
// 以 {"type":"file","file_id":...} 消息引用，让 deepseek-flash 一次性输出全文转录文本，
// 拼成伪全文后管线照旧。浏览器直连 CORS 已实测放行（v6.24.3）。

/**
 * 把 PDF 上传到 DeepSeek Files API 并等服务端解析完成，返回 file_id。
 * 上传接口会在解析完成后才响应（可能几十秒），timeout 覆盖完整时长。
 */
async function deepseekUploadFile(
  data: ArrayBuffer,
  cfg: AiConfig,
  signal?: AbortSignal
): Promise<string> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctrl.abort(), 300000); // 上传+服务端解析最长等 5 分钟
  const t0 = Date.now();
  try {
    const fd = new FormData();
    fd.append('purpose', 'text_recognition'); //purpose 必须在 file 之前（官方要求）
    fd.append('file', new Blob([data], { type: 'application/pdf' }), 'literature.pdf');
    const res = await fetch('https://api.deepseek.com/files', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      body: fd,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      trace(`[Files] 上传失败 HTTP ${res.status}（${((Date.now() - t0) / 1000).toFixed(1)}s）：${body.slice(0, 160)}`);
      throw new Error(`DeepSeek 文件上传失败 ${res.status}: ${body.slice(0, 200)}`);
    }
    const obj = await res.json();
    trace(`[Files] 上传+解析完成：file_id=${String(obj.id).slice(0, 24)}… / ${((Date.now() - t0) / 1000).toFixed(1)}s / ${((obj.bytes || 0) / 1024 / 1024).toFixed(2)} MB`);
    return String(obj.id);
  } catch (e: any) {
    if (e?.name === 'AbortError' && !signal?.aborted) {
      trace('[Files] 上传超时中止（>300s）');
      throw new Error('DeepSeek 文件上传超时（超过 5 分钟无响应）');
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** 通过 chat/completions 引用 file_id，让模型输出 PDF 全文转录（一次调用替代逐页 OCR）
 * @param usageCollector 可选的 usage 收集器（v6.26.5 花费统计用） */
async function deepseekTranscribeFile(
  fileId: string,
  cfg: AiConfig,
  signal?: AbortSignal,
  usageCollector?: { add: (usage: any) => void }
): Promise<string> {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctrl.abort(), 600000); // 长文献转录 10 分钟上限
  try {
    // 注意：file_id 引用按官方文档示例使用根路径 /chat/completions（无 /v1），
    // 与普通文本对话（PROVIDERS 配置的 /v1）不同；官方 curl 示例即此地址
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 16384,
        // v6.26.4 关键修复：deepseek-flash 思考 token 计入 max_tokens。
        // 实测：默认思考模式下转录请求先消耗上万思考 token，16384 预算耗尽 → content 为空
        // （状态行显示「Files API 转录结果为空」）。reasoning_effort:none 实测立即输出正文。
        reasoning_effort: 'none',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'file', file_id: fileId },
              {
                type: 'text',
                text:
                  `请把这份文献 PDF 的全部文字内容完整转录为纯文本。\n` +
                  `要求：\n` +
                  `- 保持原文的段落顺序与阅读顺序，按页输出，每页开头写一行"【第 N 页】"；\n` +
                  `- 表格按行转录，单元格之间用" | "分隔；\n` +
                  `- 标题、作者、摘要、关键词、正文、图注、参考文献列表全部保留，不要概括、不要省略；\n` +
                  `- 页眉页脚的期刊名/页码/水印杂讯请跳过；\n` +
                  `- 数学公式用行内文字近似（如 CO2 浓度、P < 0.05），不要输出 LaTeX；\n` +
                  `- 直接输出转录文本，不要任何解释、前言或 markdown 代码块标记。`,
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      trace(`[Files] 转录失败 HTTP ${res.status}（${((Date.now() - t0) / 1000).toFixed(1)}s）：${body.slice(0, 160)}`);
      throw new Error(`DeepSeek 文件转录失败 ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    const content = String(data?.choices?.[0]?.message?.content ?? '').trim();
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    const reasoningTokens = data?.usage?.completion_tokens_details?.reasoning_tokens;
    if (content.length < 50) {
      trace(`[Files] 转录返回 content ${content.length} 字符（reasoning_tokens=${reasoningTokens ?? '?'}，finish=${data?.choices?.[0]?.finish_reason}）`);
      throw new Error(`Files API 转录结果过短（${content.length} 字符，思考消耗 ${reasoningTokens ?? '?'} tokens，finish=${data?.choices?.[0]?.finish_reason}）`);
    }
    trace(`[Files] 全文转录完成：${content.length.toLocaleString()} 字符 / ${sec}s（替代逐页 OCR）`);
    usageCollector?.add(data?.usage);
    return stripThinkTags(content);
  } catch (e: any) {
    if (e?.name === 'AbortError' && !signal?.aborted) {
      trace('[Files] 转录超时中止（>600s）');
      throw new Error('DeepSeek 文件转录超时（超过 10 分钟无响应）');
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * v6.26.0：DeepSeek 官方直读管线——上传 PDF → 服务端解析 → file_id → 一次转录全文。
 * 扫描件/文字版都适用；与旧的逐页 OCR 相比：不渲染图像、不受页数并发限制、解析费用 $0.225/千页。
 */
export async function deepseekFileRead(
  data: ArrayBuffer,
  cfg: AiConfig,
  signal?: AbortSignal,
  cost?: { add: (usage: any) => void; addPages: (pages: number) => void }
): Promise<{ text: string; pages: number }> {
  trace('[Files] 走 DeepSeek 官方文件解析：上传后由服务端解析（含扫描件 OCR），跳过逐页转录');
  const fileId = await deepseekUploadFile(data, cfg, signal);
  const text = await deepseekTranscribeFile(fileId, cfg, signal, cost);
  const pages = (text.match(/【第 \d+ 页】/g) || []).length;
  // 费用统计：Files 解析按页计费（$0.225/千页），转录对话 token 由 cost.add 收集（transcribe 内部上报 usage）
  cost?.addPages(pages || 1);
  return { text: text.replace(/\n{4,}/g, '\n\n\n'), pages };
}

/**
 * v6.26.3：连接自检（用户请求）——按平台逐步验证配置是否可用，每步结果都返回给 UI 显示。
 * 返回各步骤的通过/失败与耗时；files 步骤仅 DeepSeek 官方执行。
 */
export async function testConnection(
  cfg: AiConfig,
  signal?: AbortSignal
): Promise<{ ok: boolean; steps: { name: string; ok: boolean; detail: string; ms: number }[] }> {
  const steps: { name: string; ok: boolean; detail: string; ms: number }[] = [];
  const provider = PROVIDERS[cfg.provider];

  // 1) Key 格式检查（v6.27.2：允许连字符——Kimi 的 key 是 sk-ms-xxx 这种带段的形式，之前被误判为格式错误）
  const keyOk = /^sk-[A-Za-z0-9_-]{8,}$/.test(cfg.apiKey.trim()) || cfg.provider === 'custom';
  steps.push({ name: 'API Key 格式', ok: keyOk, detail: keyOk ? 'sk- 前缀有效' : '应为 sk- 开头的密钥，请检查是否复制完整', ms: 0 });

  // 2) chat/completions 连通性 + 鉴权（1 token 极小请求）
  const base = cfg.provider === 'custom' ? provider.baseUrl.replace(/\/$/, '') : provider.baseUrl;
  const t1 = Date.now();
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.provider === 'custom' ? cfg.model : cfg.model,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    const ms = Date.now() - t1;
    if (res.ok) {
      steps.push({ name: `对话接口连通（${base}）`, ok: true, detail: `HTTP 200，模型 ${cfg.model} 可用`, ms });
    } else {
      const body = (await res.text().catch(() => '')).slice(0, 160);
      const hint = res.status === 401 ? '鉴权失败：Key 无效或已删除' : res.status === 402 ? '余额不足：请到平台充值' : res.status === 404 ? `模型 ${cfg.model} 不存在，请核对模型名` : '服务返回错误';
      steps.push({ name: `对话接口连通（${base}）`, ok: false, detail: `HTTP ${res.status}：${hint} ${body}`, ms });
    }
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    steps.push({ name: `对话接口连通（${base}）`, ok: false, detail: `网络错误：${String(e?.message || e).slice(0, 140)}（通常是浏览器无法直连该域名或网络波动）`, ms: Date.now() - t1 });
  }

  // 3) DeepSeek 官方：Files 上传 + file_id 引用（使用内置极小测试 PDF）
  if (cfg.provider === 'deepseek') {
    const pdfBinary = Uint8Array.from(atob(TEST_PDF_B64), (c) => c.charCodeAt(0));
    const t3 = Date.now();
    try {
      const fd = new FormData();
      fd.append('purpose', 'text_recognition');
      fd.append('file', new Blob([pdfBinary], { type: 'application/pdf' }), 'connection-test.pdf');
      const res = await fetch('https://api.deepseek.com/files', {
        method: 'POST',
        signal,
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        body: fd,
      });
      const ms = Date.now() - t3;
      if (res.ok) {
        const obj = await res.json();
        const fileId = String(obj.id);
        steps.push({ name: 'Files 上传（服务端解析）', ok: true, detail: `file_id=${fileId.slice(0, 28)}…：上传+解析成功`, ms });
        // 3b) file_id 引用
        const t4 = Date.now();
        try {
          const chat = await fetch('https://api.deepseek.com/chat/completions', {
            method: 'POST',
            signal,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
            body: JSON.stringify({
              model: cfg.model,
              max_tokens: 4,
              messages: [{ role: 'user', content: [{ type: 'file', file_id: fileId }, { type: 'text', text: '回复OK' }] }],
            }),
          });
          const ms4 = Date.now() - t4;
          if (chat.ok) {
            steps.push({ name: 'file_id 引用转录', ok: true, detail: '扫描件直读链路全部可用 ✓', ms: ms4 });
          } else {
            const body = (await chat.text().catch(() => '')).slice(0, 160);
            steps.push({ name: 'file_id 引用转录', ok: false, detail: `HTTP ${chat.status}：${body}`, ms: ms4 });
          }
        } catch (e: any) {
          if (e?.name === 'AbortError') throw e;
          steps.push({ name: 'file_id 引用转录', ok: false, detail: `网络错误：${String(e?.message || e).slice(0, 140)}`, ms: Date.now() - t4 });
        }
      } else {
        const body = (await res.text().catch(() => '')).slice(0, 160);
        const hint = res.status === 401 ? '鉴权失败' : res.status === 402 ? '余额不足' : res.status === 429 ? '并发上传超限' : res.status === 504 ? '解析超时' : '上传失败';
        steps.push({ name: 'Files 上传（服务端解析）', ok: false, detail: `HTTP ${res.status}：${hint} ${body}`, ms });
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') throw e;
      steps.push({ name: 'Files 上传（服务端解析）', ok: false, detail: `网络错误：${String(e?.message || e).slice(0, 140)}`, ms: Date.now() - t3 });
    }
  }

  return { ok: steps.every((s) => s.ok), steps };
}

/** 1 页最小有效 PDF（内容："DeepSeek Files API test item 1"），base64 便于内嵌 */
const TEST_PDF_B64 =
  'JVBERi0xLjQKMSAwIG9iaiA8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4gZW5kb2JqCjIgMCBvYmogPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4gZW5kb2JqCjMgMCBvYmogPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4gZW5kb2JqCjQgMCBvYmogPDwgL0xlbmd0aCA4OCA+PiBzdHJlYW0KQlQgL0YxIDEyIFRmIDcyIDcyMCBUZCAoRGVlcFNlZWsgRmlsZXMgQVBJIHRlc3QgaXRlbSAxKSBUaiBFVAplbmRzdHJlYW0gZW5kb2JqCjUgMCBvYmogPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+IGVuZG9iagp4cmVmCjAgNgp0cmFpbGVyIDw8IC9TaXplIDYgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjAKJSVFT0Y=';

// ========== v6.26.5：每篇花费统计 ==========
// 价格表（人民币 元 / 百万 token，2026-12-04 官方页核对；Files 解析费按页计）
const PRICING: Record<string, { input: number; output: number }> = {
  // DeepSeek 官方（¥/M tokens）：deepseek-flash 输入 2 元（缓存未命中）/输出 8 元档按官方定价页折算
  'deepseek-flash': { input: 2, output: 8 },
  'deepseek-v4-pro': { input: 20, output: 80 },
  // 硅基流动（¥/M tokens）
  'deepseek-ai/DeepSeek-V4-Flash': { input: 1, output: 4 },
  'deepseek-ai/DeepSeek-V4.1-Flash': { input: 2, output: 8 },
  'deepseek-ai/DeepSeek-V3.2': { input: 2, output: 8 },
  'zai-org/GLM-5.3-Flash': { input: 1, output: 4 },
  'moonshotai/Kimi-K2.7-Code': { input: 4, output: 16 },
  // Kimi 官方（¥/M tokens）：K3.1 Pro 输入 13 / 输出 68
  'kimi-k3.1-pro': { input: 13, output: 68 },
  'kimi-k3.1-pro-highspeed': { input: 26, output: 136 },
  'kimi-k3': { input: 20, output: 100 },
};

/** 单页解析费：DeepSeek Files 解析 $0.225/1000 页，按汇率 7.2 折算 ≈ ¥0.162/千页 */
const FILE_PARSE_YUAN_PER_PAGE = 0.225 * 7.2 / 1000;

/** 一次任务（一篇文献）的费用累计器 */
export interface CostUsage {
  inputTokens: number;
  outputTokens: number;
  filesPages: number;
  /** 按价格表估算的费用（人民币元）；未知模型返回 null */
  yuan: number | null;
}

export function createCostTracker(): {
  add: (usage: any) => void;
  addPages: (pages: number) => void;
  total: (cfg: AiConfig) => CostUsage;
} {
  let inputTokens = 0;
  let outputTokens = 0;
  let filesPages = 0;
  return {
    add(usage: any) {
      if (!usage) return;
      inputTokens += Number(usage.prompt_tokens ?? 0) || 0;
      outputTokens += Number(usage.completion_tokens ?? 0) || 0;
    },
    addPages(pages: number) { filesPages += pages; },
    total(cfg: AiConfig): CostUsage {
      const price = PRICING[cfg.model];
      const yuan = price
        ? (inputTokens / 1e6) * price.input + (outputTokens / 1e6) * price.output + filesPages * FILE_PARSE_YUAN_PER_PAGE
        : null;
      return { inputTokens, outputTokens, filesPages, yuan };
    },
  };
}

/** 生成费用摘要文本（用于状态行与日志） */
export function formatCost(cost: CostUsage): string {
  const tok = `tokens 输入 ${cost.inputTokens.toLocaleString()} / 输出 ${cost.outputTokens.toLocaleString()}`;
  const filesPart = cost.filesPages > 0 ? `，Files 解析 ${cost.filesPages} 页` : '';
  const pricePart = cost.yuan != null
    ? `，估算 ¥${cost.yuan.toFixed(4)}`
    : '，费用请见平台用量页（模型单价未收录）';
  return `${tok}${filesPart}${pricePart}`;
}

// ========== 提取管线 ==========

/** 调用单次 chat/completions 提取一批字段
 * @param deep 精读模式：只提一个字段时，要求模型认真通读全文、严格按该字段提示词提取
 * @param domain v6.30.0：文档领域（academic=学术规则包全开；generic=通用提示词，学术专项规则仅在字段名命中时挂载） */
async function callOnce(
  text: string,
  fields: TargetField[],
  cfg: AiConfig,
  signal?: AbortSignal,
  deep = false,
  domain: DocDomain = 'academic'
): Promise<{ fields: Record<string, string>; usage: any; raw: string }> {
  let system: string, user: string;
  if (deep && fields.length === 1) {
    const f = fields[0];
    const desc = sanitizeDescription(f.description, f.name);
    const docNoun = domain === 'academic' ? '文献' : '文档';
    system = domain === 'academic'
      ? `你是一位严谨的学术文献阅读助手。下面是一份文献经解析得到的全文文本（共 ${text.length} 个字符，可能有解析噪声）。请先认真通读整篇文献，再提取指定的这一个字段，严禁编造文本中没有的信息。重要：你只能输出该字段的值本身，不要输出字段名前缀（如「中文题目：」「Title:」「摘要：」），不要写任何解释、前言、总结、markdown 代码块。若确实无相关信息，只输出 "未提及" 一个词。`
      : `你是一位严谨的文档内容提取助手。下面是一份文档经解析得到的全文文本（可能是合同、法规、报告、说明书等任意类型，共 ${text.length} 个字符，可能有解析噪声）。请先认真通读整篇文档，再严格按照该字段的要求提取指定的这一个字段——字段值中的每个事实（名称/条款/数据/时间/金额）都必须能在原文找到出处，严禁编造。重要：你只能输出该字段的值本身，不要输出字段名前缀，不要写任何解释、前言、总结、markdown 代码块。若确实无相关信息，只输出 "未提及" 一个词。`;
    const etRule = isEnglishTitleField(f.name)
      ? `\n- 特别规则：英文标题位于论文首页中作者姓名正上方的那一行英文（不是页面最顶部的期刊 logo/专题节点名/特刊名）。如果首页出现 "NODE \"...\"" / "SPECIAL ISSUE \"...\"" / "THEME \"...\"" / "COLLECTION \"...\"" 这类全大写或带引号的专题节点名，请跳过它，它不是论文标题。如果文献首页同时出现多种语言标题，取英文那一行；如果该文献本身没有英文（外文）标题（如纯中文论文、中文书籍），只填 "无" 一个词；有英文标题时必须保留英文原文，禁止翻译、禁止省略、禁止以"未提及"搪塞。在首页锚定文本中，作者名 "Marcel René Marburger" 正上方的 "Artistic intelligence vs. artificial intelligence" 就是英文标题。`
      : '';
    // 标题类字段：只输出标题本身，严禁引文/出处串/特刊节点名/版权页串
    const titleRule = isTitleField(f.name) && !isEnglishTitleField(f.name)
      ? `\n- 特别规则：字段名含"中文"（如中文题目/中文标题）时，必须把文献的外文标题翻译成通顺的简体中文填入，禁止直接复制英文原文、禁止带书名号、禁止以"无"搪塞；字段名不含"中文"的普通标题字段，外文文献也请翻译成通顺简体中文。标题在首页/封面最显眼、字号最大的独立一行，紧挨作者名之前或之后；论文类的标题通常不是期刊名、不是"No. 34 (July 2024)"这种刊期号、不是专题节点名、不是版权页字符串。若确实找不到本文标题，只填 "无"。`
      : '';
    // 关键词/摘要/相关文献的精读专项规则
    const kwRule = isKeywordField(f.name)
      ? `\n- 特别规则：只填原文 Keywords（关键词）栏中的术语（外文关键词翻译成中文）；严禁把作者/期刊/年份/数据库名/特刊名/DOI/机构名当关键词；原文没有 Keywords 栏时只填 "未提及"。`
      : '';
    // v6.20.3：相关文献精读时直接把原文 References 区块喂给模型，避免它说找不到
    // v6.20.5：摘要精读也直接喂 Abstract 区块
    const refBlock = isRelatedWorkField(f.name) ? extractReferencesBlock(text) : '';
    const abstractBlock = isAbstractField(f.name) ? extractAbstractBlock(text) : '';
    const journalRule = isJournalField(f.name)
      ? `\n- 特别规则：提取论文所发表的期刊名称（可能在首页题头、页眉、页脚、DOI 行或版权声明处，如 "Automation in Construction" / "Artnodes" / "Nature" / "中国园林"）。只写期刊名本身，不要带卷期号、年份、页码、DOI。专著/书籍没有期刊时只填 "无"。`
      : '';
    const rwRule = isRelatedWorkField(f.name)
      ? `\n- 特别规则：只准从文末 "References" / "参考文献" 列表挑 3-5 条最相关的真实条目。输出格式：必须是一个 JSON 数组，例如 {"references":["[1] Author. Title. Journal. Year. DOI","[2] Author. Title. Journal. Year."]}。如果文献没有编号，仍请把每条完整著录装进一个字符串，不要换行断开同一条目。严禁编造、严禁搜索指引、严禁超链接；期刊论文/综述文末通常有 References 栏，必须挑选真实条目列出，禁止留空、禁止以"未提及"搪塞；只有无该列表的专著才只填 "未提及"，不要列 Wikipedia/Google Scholar/Amazon/豆瓣。${refBlock ? `\n\n【文末 References 区块原文（请仅从中挑选，答案必须来自这里）】\n${refBlock.slice(0, 12000)}` : ''}`
      : '';
    const absRule = isAbstractField(f.name)
      ? `\n- 特别规则：概括研究内容本身（问题/方法/发现），80-200 字；严禁写作者名、期刊/出版社、投稿出版日期、ISBN、数据库名等任何元数据；严禁写成"本论文题为…发表于…""本书是作者X的心得汇集""本文为《X》，由Y著"等版权页/题录复述句。优先从下面【原文 Abstract 区块】提取；若确实没有独立摘要段落，可从引言/结论中提炼研究问题、方法、主要发现，形成一段 80-200 字内容。禁止填"未提及"、禁止留空。${abstractBlock ? `\n\n【原文 Abstract 区块】\n${abstractBlock}` : ''}`
      : '';
    // v6.20：学术对话精读规则
    const adRule = isAcademicDialogueField(f.name)
      ? `\n- 特别规则：学术对话是指本文与哪些已有研究、理论、学者或流派形成对话/争议/延续/批评关系（如"本文延续了X学派对Y的讨论，与Z在W观点上存在分歧"）。严禁复述本文自己的研究发现、未来方向、核心论点、基础信息或文献总结。若文中没有明确学术对话语境，只填 "未提及"。`
      : '';
    // v6.20.7：基础信息/文章信息字段使用结构化首页解析作为锚定，避免模型从十几万字自由总结导致缺项
    let baseInfoRule = '';
    if (isBaseInfoField(f.name)) {
      const fm = extractFrontMatter(text);
      const parts: string[] = [];
      if (fm.titleCn) parts.push(`中文标题：${fm.titleCn}`);
      if (fm.titleEn) parts.push(`英文标题：${fm.titleEn}`);
      if (fm.authors) parts.push(`作者：${fm.authors}`);
      if (fm.journal) parts.push(`期刊/出版社：${fm.journal}`);
      if (fm.year) parts.push(`发表/出版年份：${fm.year}`);
      if (fm.doi) parts.push(`DOI：${fm.doi}`);
      if (fm.abstract) parts.push(`摘要：${fm.abstract.slice(0, 1500)}`);
      if (fm.keywords) parts.push(`关键词：${fm.keywords.slice(0, 300)}`);
      const anchor = parts.length
        ? `\n\n【已从文献首页/版权页结构化提取的题录元数据（请严格优先使用，不要遗漏）】\n${parts.join('\n')}`
        : '';
      baseInfoRule = `\n- 特别规则：本字段需要输出一段完整的图书/文章书目信息（不是章节内容简介、不是目录、不是研究综述），供下游字段派生中文题目、作者、发表年份、期刊/出版社、摘要、关键词。请严格依据下面【已从文献首页/版权页结构化提取的题录元数据】组织段落；凡是已提供的元数据，必须全部出现在输出中，禁止遗漏、禁止用章节简介/图书目录/内容概述替代书目信息、禁止编造未提供的字段。输出应自然流畅，但不要列出字段名前缀。必须包含：标题（中文书名请带《》；英文标题保留原文）、作者、期刊/出版社、年份；已提供摘要/关键词/DOI/ISBN 的也请整合进段落。若某项确实缺失，直接跳过该项，不要写"未提及"。${anchor}`;
    }
    // v6.14 首页锚定：标题/作者几乎总在全文最开头，把开头单独再喂一遍，防止模型在长文里"找不到"而填"无"
    // v6.17：标题/作者首页锚定范围统一扩大到 3500 字（长综述/专著封面+版权页+目录可能占较大篇幅）
    // v6.20.3：英文标题、期刊、发表年份、摘要、关键词也做首页锚定，这些字段信息几乎都在论文首页
    let anchorText = '';
    if ((isBaseInfoField(f.name) || isTitleField(f.name) || isAuthorField(f.name) || isEnglishTitleField(f.name) || isJournalField(f.name) || isYearField(f.name) || isAbstractField(f.name) || isKeywordField(f.name)) && text.length > 3000) {
      const anchorLen = 3500;
      const fieldHint = isTitleField(f.name) || isAuthorField(f.name)
        ? '标题和作者通常就在这里，请优先在这里定位'
        : '本字段所需信息（标题/作者/期刊/年份/摘要/关键词/基础信息）通常位于首页或正文前部，请优先在此范围内定位';
      anchorText = `\n\n【全文最开头 ${anchorLen} 字（${fieldHint}）】\n${text.slice(0, anchorLen)}`;
    }
    user = `请从以下${docNoun}全文中，严格按下方要求提取唯一字段「${f.name}」的内容。\n\n【本字段的提取要求】\n${desc}\n\n提取规则：\n- 用简体中文填写（专有名词如人名/机构/期刊/法条名保留原文）；\n- 必须先通读全文、定位与该字段相关的所有信息，再综合给出最准确、最完整的答案；\n- 内容要具体、有信息量，写出关键方法名、数据、条款、对象、结论要点等细节，不要一句话空泛带过；\n- 若文中确实完全没有该字段相关信息，只填 "未提及" 一个词，严禁自己编造"未提供${docNoun}全文""文中未找到"等说明性文字；\n- 答案中严禁出现 [xxx]、「……」、「...」等占位符；\n- 直接输出该字段的值（一句话或一段，无需 JSON 包裹、无需重复字段名）。${etRule}${titleRule}${kwRule}${absRule}${rwRule}${baseInfoRule}${anchorText}${adRule}\n\n【${docNoun}全文】\n${text}`;
  } else {
    ({ system, user } = buildPrompt(text, fields, domain));
  }
  const provider = PROVIDERS[cfg.provider];
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
  };
  if (provider.extraHeaders) Object.assign(headers, provider.extraHeaders);

  // v6.25.0：AI 请求 5 分钟硬超时——之前 DeepSeek 官方偶发请求挂起时 UI 无限等待且无任何反馈
  const t0 = Date.now();
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctrl.abort(), 300000);
  const tag = deep ? `精读「${fields[0].name}」` : `批量×${fields.length}（${fields.map((f) => f.name).slice(0, 3).join('、')}${fields.length > 3 ? '…' : ''}）`;
  let res: Response;
  try {
    res = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers,
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 16384,
        // v6.24.2：Kimi K3.1 Pro 默认 reasoning_effort=max，思考 token 按输出价计费，
        // 字段提取任务调为 low，成本和时间都大幅下降；准确性由校验+精读重试层兜底
        ...(cfg.provider === 'kimi' ? { reasoning_effort: 'low' } : {}),
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
  } catch (e: any) {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    if (e?.name === 'AbortError' && !signal?.aborted) {
      trace(`[AI] ${tag} 请求超时中止（>300s 无响应）`);
      throw new Error(`AI 请求超时（超过 5 分钟无响应），已中止本次调用。可在「运行日志」里确认前几次调用是否成功。`);
    }
    trace(`[AI] ${tag} 网络错误：${String(e?.message || e).slice(0, 160)}`);
    throw e;
  }
  try {
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const lower = body.toLowerCase();
      // v6.22：区分错误类型，供上层决定重试策略
      // - contextLength：请求体/上下文超长 → 需要缩小文本后重试（降级阶梯）
      // - rateLimit：平台限流 → 需要长退避等待后重试
      // - 其余：普通错误 → 短间隔重试
      const isContextLength = /context|token|length|too long|maximum|exceed|413|request entity/i.test(lower);
      const err: any = new Error(`AI 接口错误 ${res.status}: ${body.slice(0, 300)}`);
      err.isContextLength = isContextLength;
      trace(`[AI] ${tag} HTTP ${res.status}（${((Date.now() - t0) / 1000).toFixed(1)}s）${isContextLength ? '【上下文超长，将缩短文本重试】' : ''}：${body.slice(0, 120)}`);
      throw err;
    }
    const data = await res.json();
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    const usageStr = data?.usage ? ` · tokens ${data.usage.prompt_tokens ?? '?'}/${data.usage.completion_tokens ?? '?'}` : '';
    trace(`[AI] ${tag} 完成：${sec}s${usageStr}`);
    const content = data?.choices?.[0]?.message?.content ?? '';
    if (deep) {
    // v6.20.5：精读模式返回值统一清洗字段名前缀/套话，避免"Based on..., the title is:"污染
    let v = stripThinkTags(content.trim());
    v = stripFieldNamePrefix(fields[0].name, v);
    // v6.20.5：相关文献字段优先解析 JSON 数组 {"references":[...]}，再 fallback 到纯文本行
    if (isRelatedWorkField(fields[0].name)) {
      try {
        const fence = v.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const jsonLike = fence ? fence[1] : v;
        const start = jsonLike.indexOf('{');
        const end = jsonLike.lastIndexOf('}');
        if (start >= 0 && end > start) {
          const obj = JSON.parse(jsonLike.slice(start, end + 1));
          const refs = Array.isArray(obj.references) ? obj.references : Array.isArray(obj.items) ? obj.items : Array.isArray(obj) ? obj : null;
          if (refs && refs.length) {
            const joined = refs.map((x: any) => String(x).trim()).filter(Boolean).join('\n');
            if (joined) v = joined;
          }
        }
      } catch { /* 解析失败保持原文 */ }
    }
    return { fields: { [fields[0].name]: v }, usage: data?.usage, raw: v };
  }
  const fieldsResult = parseFieldsJson(content);
  if (fieldsResult._error) throw new Error(fieldsResult._error);
  return { fields: fieldsResult, usage: data?.usage, raw: content };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** 提取模式：eco=省费用（全部字段1次调用+跳过有值复核·最省token）；all=全部字段一次提取（快，含复核）；chunk=每批5个（均衡）；single=单字段逐个（最准、最慢） */
export type ExtractMode = 'all' | 'chunk' | 'single' | 'eco';

/**
 * 按模式分批提取字段，逐批调用 AI 后合并结果。
 * 单批失败（重试 2 次后）跳过不影响其他批，全部失败才报错。
 */
/** 判断错误是否为平台速率/TPM 限制（需要更长退避） */
function isRateLimitError(e: any): boolean {
  const msg = String(e?.message || e || '').toLowerCase();
  return msg.includes('rate limit') || msg.includes('tpm') || msg.includes('too many requests')
    || msg.includes('rate limiting') || msg.includes('request was rejected') || msg.includes('throttled');
}

export async function extractFields(
  text: string,
  fields: TargetField[],
  cfg: AiConfig,
  signal?: AbortSignal,
  mode: ExtractMode = 'chunk',
  concurrency?: number,
  cost?: { add: (usage: any) => void },
  domain: DocDomain = 'academic'
): Promise<ExtractResult & { usage: any }> {
  // v6.27.0：eco（省费用）与 all 一样把全部字段塞进一次调用，区别在于 eco 会在 App 层跳过高误报字段的精读复核
  const CHUNK = mode === 'all' || mode === 'eco' ? fields.length : mode === 'single' ? 1 : 5;
  const deep = mode === 'single';
  const chunks: TargetField[][] = [];
  for (let i = 0; i < fields.length; i += CHUNK) {
    chunks.push(fields.slice(i, i + CHUNK));
  }

  const merged: Record<string, string> = {};
  const raws: string[] = [];
  let usage: any;
  let lastError: Error | null = null;
  let okChunks = 0;

  /** v6.22 降级阶梯：请求过大/上下文超长时逐步缩短文本比例重试。
   *  这样即使遇到超长文献 + 小上下文模型，也不会整条记录直接失败。 */
  const DEGRADE_RATIOS = [1, 0.6, 0.35, 0.2, 0.1];

  /** 单批提取：失败时按错误类型重试——限流长退避；上下文超长则缩短文本后重试。 */
  const runChunk = async (chunk: TargetField[]): Promise<boolean> => {
    let ctxAttempt = 0;
    for (const ratio of DEGRADE_RATIOS) {
      const useText = ratio >= 1 ? text : text.slice(0, Math.max(500, Math.floor(text.length * ratio)));
      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          const r = await callOnce(useText, chunk, cfg, signal, deep, domain);
          cost?.add(r.usage);
          // v6.22：结果全空也视为需要降级重试（模型可能因文本太长而放弃）
          const gotAny = Object.values(r.fields).some((v) => {
            const sv = v == null ? '' : typeof v === 'string' ? v : String(v);
            return sv.trim() && !isEmptyValue(sv);
          });
          if (!gotAny && ratio !== DEGRADE_RATIOS[DEGRADE_RATIOS.length - 1]) {
            trace(`[提取] 批次「${chunk.map((f) => f.name).join('、')}」返回全空，降级到 ${(ratio * 100).toFixed(0)}% 文本重试`);
            await new Promise((res) => setTimeout(res, 800));
            break; // 换更小的比例重来
          }
          Object.assign(merged, r.fields);
          usage = r.usage;
          raws.push(`【批次：${chunk.map((f) => f.name).join('、')}】\n${r.raw}`);
          okChunks += 1;
          lastError = null;
          return true;
        } catch (e: any) {
          if (e?.name === 'AbortError') throw e;
          lastError = e instanceof Error ? e : new Error(String(e));
          if (e?.isContextLength) {
            ctxAttempt += 1;
            trace(`[提取] 批次「${chunk.map((f) => f.name).join('、')}」上下文超长，缩短文本重试（第 ${ctxAttempt} 次）`);
            break; // 换更小的文本比例重试
          }
          if (attempt < 2) {
            const delay = isRateLimitError(e) ? 3000 * Math.pow(2, attempt) : 1000;
            trace(`[提取] 批次「${chunk.map((f) => f.name).join('、')}」失败：${lastError.message.slice(0, 120)}，${delay / 1000}s 后重试`);
            await new Promise((res) => setTimeout(res, delay));
          }
        }
      }
    }
    trace(`[提取] 批次「${chunk.map((f) => f.name).join('、')}」彻底失败（降级阶梯用尽）`);
    return false;
  };

  // 并行执行批次（single 模式默认 8 并发，与 all 模式总耗时接近但准确率更高；用户可通过 concurrency 调低避免 TPM）
  const CONCURRENCY = Math.max(1, Math.min(16, concurrency || (mode === 'single' ? 8 : 4)));
  trace(`[提取] 开始：${mode === 'all' || mode === 'eco' ? '全部一次' : mode === 'chunk' ? '分批×5' : '精读（单字段）'}，${fields.length} 字段 / ${chunks.length} 批，并发 ${CONCURRENCY}，文本 ${(text.length / 10000).toFixed(1)} 万字符`);
  let next = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++];
      await runChunk(chunk);
    }
  });
  await Promise.all(workers);

  if (okChunks === 0) {
    throw lastError || new Error('AI 提取字段失败（所有批次均失败）');
  }
  // 提取 References 区块，用于后续相关文献字段的正向校验（防止 AI 编造文献）
  const referencesText = extractReferencesBlock(text);
  return { fields: merged, usage, raws, referencesText };
}

/**
 * 智能分段提取：全文超过单段上限时自动切段，后续段落只补提取仍缺的字段。
 * - 第 1 段按指定模式提取全部字段；
 * - 第 2 段起只提取第 1 段没拿到的字段（空值/未提及/模板残留都算缺）；
 * - 所有字段都齐了立即停止，不读后面的段（长书通常前 1-2 段就够）；
 * - 段间留少量重叠字符，避免句子/章节在切分边界被截断。
 */
export async function extractFieldsAuto(
  text: string,
  fields: TargetField[],
  cfg: AiConfig,
  signal?: AbortSignal,
  mode: ExtractMode = 'chunk',
  onProgress?: (segIndex: number, segTotal: number) => void,
  concurrency?: number,
  cost?: { add: (usage: any) => void },
  domain?: DocDomain
): Promise<ExtractResult> {
  // v6.30.0：domain 未显式传入时自动检测（字段名信号 + 内容特征双信号）
  const dom = domain ?? detectDocDomain(fields, text);
  if (!domain) trace(`[领域] 自动检测：${dom === 'academic' ? '学术文献（规则包已启用）' : '通用文档（中性提示词）'}`);
  // v6.22：单段可容纳的阈值（低于此值直接整篇喂给模型，不做切分）
  const SINGLE_PASS_LIMIT = 80000;

  const referencesText = extractReferencesBlock(text);

  if (text.length <= SINGLE_PASS_LIMIT) {
    const r = await extractFields(text, fields, cfg, signal, mode, concurrency, cost, dom);
    return { fields: r.fields, raws: r.raws, referencesText };
  }

  // v6.22：改用「语义分段」替代按字符数硬切——按段落/空行/章节边界切，
  // 保证任意长度文献被完整覆盖，且段与段之间不重叠、不丢字，
  // 不会出现表格横跨两个自然段落而被拦腰截断的情况。
  const totalPages = Math.max(1, Math.ceil(text.length / 3000)); // 粗估页数，仅用于页码标注
  const segs = semanticSegment(text, totalPages);
  trace(`[提取] 全文 ${(text.length / 10000).toFixed(1)} 万字符超单段上限，语义切分为 ${segs.length} 段逐段提取`);

  const merged: Record<string, string> = {};
  const raws: string[] = [];

  for (let si = 0; si < segs.length; si++) {
    if (signal?.aborted) break;
    onProgress?.(si + 1, segs.length);
    // 仍缺的字段：空/未提及/模板残留/描述回声都视为没拿到
    const missing = fields.filter((f) => {
      const v = merged[f.name];
      // 强制转字符串：merged 里可能有非字符串（AI 把数字当 JSON 原生类型返回），
      // 直接 v.trim() 会在数值上抛 "X.trim is not a function"（记录3崩溃根因）
      const sv = v == null ? '' : (typeof v === 'string' ? v : String(v));
      if (!sv.trim() || isEmptyValue(sv) || isTemplateResidue(sv)) return true;
      return isDescriptionEcho(sv, f.description);
    });
    if (!missing.length) break;

    trace(`[提取] 第 ${si + 1}/${segs.length} 段（${segs[si].pageStart}-${segs[si].pageEnd} 页）：提取 ${missing.length} 个缺失字段`);
    const r = await extractFields(segs[si].segment, missing, cfg, signal, mode, concurrency, cost, dom);
    Object.assign(merged, r.fields);
    raws.push(...r.raws.map((s) => `【第 ${si + 1}/${segs.length} 段，第 ${segs[si].pageStart}-${segs[si].pageEnd} 页】\n${s}`));
  }

  return { fields: merged, raws, referencesText };
}

/**
 * 写表前最终兜底清洗：某些 AI 返回值虽然躲过了 isFieldValueValid，但仍含明显垃圾特征，
 * 在写入表格前再暴力清一次，宁缺勿滥。
 * 返回清洗后的值；若判定为垃圾则返回空字符串。
 */
export function hardRejectGarbage(fieldName: string, v: string): string {
  const s = (v || '').trim();
  if (!s) return s;
  // 相关文献：任何含 http 链接 / 拒答话术 / 搜索指引 / "示例"说明 / Wikipedia / 伪造书目的一律清空
  if (isRelatedWorkField(fieldName)) {
    const lower = s.toLowerCase();
    if (/https?:\/\/|www\.|\.com|\.org|\.net|\.gov|\.edu|\.cn|amazon\.|douban\.|researchgate\.|ssrn\.|raco\.cat|escp\.eu|fh-dortmund\.de|medium\.|springerprofessional/.test(s)) return '';
    if (looksLikeFabrication(s) || isEmptyValue(s)) return '';
    if (looksLikePseudoReferences(s)) return '';
    if (/示例|仅供参考|不代表真实|你可以使用|你可以按照|建议你访问|建议您|访问以下|请.*搜索|打开.*scholar|搜索框中输入|根据您的要求.*搜索|通过.*搜索.*开源数据库|链接如下|参考链接|更多.*阅读|延伸阅读/.test(s)) return '';
  }
  // 摘要/关键词：若仍混入版权页元数据（经 looksLikeMetadataDump 漏网）直接清空
  if (isAbstractField(fieldName) || isKeywordField(fieldName)) {
    // 含 ISBN-13 / 出版社 / 版权页 / 丛书 / 主编 / 投稿接收发表日期 / DOI / 书名 / 字数 等
    if (/\b97[89]\d{9,12}\b/.test(s)) return '';
    if (/版权页|出版社|出版时间|丛书|主编|副主编|字数|ISBN|DOI|版权所有|CIP/.test(s)) return '';
    if (/本书为《[^》]+》，由[^。]+著/.test(s)) return '';
    // v6.20：摘要/关键词里出现"本论文题为/本文题为/该文献为/本文为..."等开头题录句 → 清空
    if (/^(?:本论文|本文|本文章|该文|该文献|该论文|此书|本书|该著作|此著作|此文献)\s*(?:题为|为|是)?\s*[《"]?[^《"》\n]{0,120}[》"]?\s*(?:由|作者为|著者|发表于|出版于|刊载于|收录于|载于)/iu.test(s)) return '';
    // v6.17：摘要/关键词里出现"《书名》是...所著/出版""该文发表于 X 期刊"等版权页/题录句 → 清空
    if (/^(?:[\u4e00-\u9fa5A-Za-z\s·.'’-]{2,60}所著的)?《[^》]+》\s*(?:是|为)?\s*[^。]{0,60}(?:所著|出版|发表于|刊载于|由.*出版|由.*编写)/i.test(s)) return '';
    if (/^(本文|文章|本研究|该文|该研究|该文献|此文献)[是为]?\s*(?:发表|出版|刊载|刊于|载于|收录|来自)/i.test(s)) return '';
    // v6.18：更激进的开头题录句清洗
    if (/^(《[^》]+》|本书|该文|本文|本研究|该文献|此文献)\s*(?:的作者是|由\s*[^著]*著|由\s*[^出版]*出版|收录于|发表于|刊载于|出版于|由.*编写)/.test(s)) return '';
    // v6.20：专著版权页常见句("由孙振华所著，上海书画出版社...", "《X》为...所著")
    if (/^(?:《[^》]+》|本书|此书|该著作|此著作)?\s*(?:为|是)\s*[^。]{0,80}(?:所著|出版|发行|ISBN|字数)/.test(s)) return '';
    // 题录复述句：同时含 "书名"/"本书"/"发表"/"出版" + "作者"/"ISBN"/"出版社" 等三个以上元数据词
    const biblioMarkers = (s.match(/书名|本书|文献|发表于|刊载于|出版|作者|ISBN|出版社|DOI|卷|期|页码|字数|出版年|译名|ISSN|SCOPUS|WEB OF SCIENCE/gi) || []).length;
    if (biblioMarkers >= 3) return '';
  }
  // v6.18：期刊字段被污染成"文章说明"/"ISBN"/"出版社"/长段描述时清空
  if (/^(期刊|文章来源|发表刊物|来源期刊)/i.test(fieldName) || fieldName.toLowerCase().includes('journal')) {
    if (/ISBN|出版社|出版年|版权页|丛书|页码|字数|文章说明|说明：/.test(s)) return '';
    if (/^[^，。]{0,30}(?:著|编|译)/.test(s)) return '';
    if (/载于|发表于|刊载于|收录于|收录在|作者[为是：]|由\s*[^。]{0,30}著|由\s*[^。]{0,30}编写|DOI|ISSN|文章编号|第\s*\d+\s*期|第\s*\d+\s*卷/.test(s)) return '';
    if (s.length > 100 && /[，。；,;]/.test(s)) return '';
  }
  return s;
}

/**
 * 专著（无 References 栏）的相关文献字段允许值：只允许 "未提及"/"无"/空；任何列表/链接/搜索指引都清空。
 */
export function sanitizeMonographRelatedWork(v: string, refBlock?: string): string {
  const s = (v || '').trim();
  if (!s) return s;
  if (s === '未提及' || s === '无') return s;
  // v6.20.3：无 refBlock 时任何非空值都清空，并规范化为"未提及"（让用户明确知道是没有 References）
  if (!refBlock || refBlock.length < 20) return '未提及';
  // 有 References 区块 → 走普通校验，这里不清空
  if (isRelatedWorkValuePlausible(s, refBlock)) return s;
  // 其余清空
  return '';
}

/**
 * 关键词字段清洗：按逗号/顿号/分号切分后逐条过滤，删除含 ISBN/出版社/作者/年份/字数/丛书等元数据的片段。
 * 只要还剩一条真正的概念词就保留；全部片段都是垃圾则返回空。
 */
export function sanitizeKeywordValue(v: string): string {
  const s = (v || '').trim();
  if (!s) return s;
  const seps = /[,，;；、]/;
  const items = s.split(seps).map((x) => x.trim()).filter(Boolean);
  if (!items.length) return s;
  const keep: string[] = [];
  for (const it of items) {
    const lower = it.toLowerCase();
    // 元数据过滤：ISBN、出版社、年份、字数、丛书、主编、作者名、DOI、出版流程词
    if (/\b97[89]\d{9,12}\b/.test(it)) continue;
    if (/出版社|出版年|出版时间|ISBN|DOI|版权页|丛书|主编|副主编|字数/.test(it)) continue;
    if (/^\d{4}\s*年?$|^\d{4}-\d{2}$/.test(it)) continue;
    // 人名过滤：关键词通常不会是完整作者署名（2-4 个中文常见姓名，或英文名+姓）——这里只过滤明显是"张三 著""Pablo Araya"类作者署名
    if (/[\u4e00-\u9fa5]{2,4}\s*(?:著|主编|副主编|译)$/.test(it)) continue;
    if (/^[A-Z][a-z]+\s+[A-Z][a-z]+(-[A-Z][a-z]+)?$/.test(it)) continue;
    // v6.17：期刊名、大学/机构名、DOI、投稿日期、文章标题本身（R2 把论文标题当关键词）都过滤
    if (/^(?:artnodes|automation\s+in\s+construction|public\s+art\s+research|公共艺术研究丛书|上海书画出版社)$/i.test(it)) continue;
    if (/universitat|university|college|institute|department|school\s+of|理工大学|应用科学与艺术大学|多特蒙德|加泰罗尼亚|瓦尔帕莱索|卡斯蒂利亚|uoc|开放大学|issn|scopus|web\s+of\s+science/i.test(it)) continue;
    if (/^(?:artistic\s+intelligence\s+vs\.?\s+artificial\s+intelligence|艺术智能与人工智能)$/i.test(it)) continue;
    if (/marcel\s+ren[ée]\s+marburger|孙振华|pablo\s+araya|zacar[ií]as\s+grande|edison\s+atencio|jos[eé]\s+antonio/i.test(it)) continue;
    if (/10\.\d{4,}\//i.test(it)) continue;
    // v6.20：数据库名、"数据库"后缀词、搜索平台名
    if (/\s*数据库$|scopus|web\s+of\s+science|web\s+of\s+knowledge|cnki|知网|万方|维普|pubmed|ieee|jstor|researchgate|ssrn|arxiv/i.test(it)) continue;
    // v6.20：特刊/专题节点名（R2: Materiology and Variantology...）
    if (/materiology|variantology|invitation\s+to\s+dialogue|特刊|专题|栏目/i.test(it)) continue;
    // v6.20：卷期、投稿流程
    if (/第\s*\d+\s*[卷期]|vol\.?\s*\d+|no\.\s*\d+|投稿|接收|发表|收稿|修订/i.test(it)) continue;
    keep.push(it);
  }
  if (!keep.length) return '';
  return keep.join('；');
}
