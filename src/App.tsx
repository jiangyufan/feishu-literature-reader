import './App.css';
import { bitable, FieldType, ITableMeta, IFieldMeta } from '@lark-base-open/js-sdk';
import {
  Button,
  Form,
  Input,
  Select,
  Banner,
  Spin,
  Toast,
  Checkbox,
  Collapsible,
} from '@douyinfe/semi-ui';
import { useState, useEffect, useRef, useCallback } from 'react';
import { parsePdf, assessTextQuality, TextQuality, getPdfPageCount } from './lib/pdf';
import { extractFieldsAuto, extractFrontMatter, extractReferencesBlock, PROVIDERS, ProviderId, TargetField, ExtractMode, ExtractResult, isDescriptionEcho, isFieldValueValid, isTitleField, isChineseTitleField, isKeywordField, isAbstractField, isRelatedWorkField, isAuthorField, isYearField, isJournalField, sanitizeAuthorValue, sanitizeJournalValue, normalizeYearValue, isAcademicDialogueField, isBaseInfoField, looksLikeFabrication, looksLikeBaseInfoDump, normalizeSpecialFieldValue, titleNeedsRecheck, TITLE_GUARD_VER, modelLabel, stripThinkTags, stripFieldNamePrefix, hardRejectGarbage, sanitizeMonographRelatedWork, sanitizeKeywordValue, removeRepeatedSegment, isLikelyForeignTitle, looksLikeDialogueCrossTalk, isEnglishTitleField, isEmptyValue, pickVisionModel, ocrPdfPages, deepseekFileRead, testConnection, createCostTracker, formatCost, isBaseInfoFieldName } from './lib/ai';
import { trace, setTraceHook } from './lib/trace';
import { detectDocKind, parseDocx, parseOdt, parseRtf, parseHtmlText, imageToDataUrl } from './lib/docs';
import { transcribeImage } from './lib/ai';

type RecState = {
  recordId: string;
  name: string;
  token?: string;
  status: 'pending' | 'downloading' | 'parsing' | 'generating' | 'done' | 'skipped' | 'error';
  message: string;
  skipped?: boolean;
  successCount?: number;
  failCount?: number;
  failedFields?: string[];
  // “仅补提空字段”模式下，本记录实际要提取的字段子集（预扫算好）
  onlyFields?: TargetField[];
};

const LS_KEY = 'literature_reader_cfg';
const CACHE_PREFIX = 'litcache:';
// 配置版本：v6.9（=2）起"仅补提空字段"默认改为不勾选，旧存储只恢复 API 配置、不再恢复旧勾选状态
const CFG_VER = 2;
// 面板版本号（显示在标题 + 写入每条记录的完成/失败消息，便于从导出截图追溯实际运行的代码版本）
const APP_VER = 'v6.30.0';
// 缓存结构版本：v6.14（=3）起缓存只存有效值；旧结构缓存（无 cacheVer 或版本更低）整体作废，
// 根除"历史污染值长年留在缓存里 → 写不进（被校验拦）也清不掉（被 hasNew 误判为有值）"的死锁。
const CACHE_VER = 14;

/** 把 js-sdk 字段描述（可能为 {content:[{text}]} 或字符串）提取为纯文本提示词 */
function descToText(d: any): string {
  if (!d) return '';
  if (typeof d === 'string') return d;
  if (Array.isArray(d?.content)) {
    return d.content.map((seg: any) => seg?.text ?? seg?.content ?? '').join('');
  }
  if (typeof d?.content === 'string') return d.content;
  return '';
}

/** 缓存键：记录 ID + 附件 token（token 随重新上传变化，避免误命中旧缓存） */
function cacheKey(recordId: string, token?: string): string {
  return CACHE_PREFIX + recordId + ':' + (token || '');
}
function getCache(key: string): { fields: Record<string, string>; guardVer: number } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    // v6.14：旧结构缓存（无 cacheVer 或版本低于当前）整体作废——历史缓存里可能存着
    // 拒答话术/元数据罗列等污染值，作废重提比带着污染值跑十轮都可靠
    if (typeof obj?.cacheVer !== 'number' || obj.cacheVer < CACHE_VER) return null;
    if (obj?.fields && typeof obj.fields === 'object') {
      // guardVer：标题防呆版本。旧缓存（v6.10 之前写入）没有该字段 → 视为 0（标题"无"未经过防呆确认）
      return { fields: obj.fields, guardVer: typeof obj.guardVer === 'number' ? obj.guardVer : 0 };
    }
    return null;
  } catch {
    return null;
  }
}
function setCache(key: string, fields: Record<string, string>) {
  try {
    // v6.14：只缓存有效值——拒答话术/元数据罗列/占位符/引文串不进缓存，
    // 否则它们会让清理循环的 hasNew 误判"本次有值"而跳过擦表（污染死锁的根源）
    // v6.16.2：缓存校验也传入 extra（baseInfo + referencesText），避免相关文献/摘要因缺上下文而通过
    const clean: Record<string, string> = {};
    const baseInfo = fields['基础信息'] || fields['文章信息'] || '';
    const referencesText = fields['相关文献'] || fields['参考文献'] || ''; // 缓存阶段可用已提的相关文献文本近似（或空）
    for (const [k, raw] of Object.entries(fields || {})) {
      let s = normalizeSpecialFieldValue(k, String(raw ?? '')).trim();
      // v6.20.5：去掉模型返回里常见的"字段名："前缀和解释套话
      s = stripFieldNamePrefix(k, s);
      if (!s) continue;
      // v6.20.1：关键词缓存前先清洗，避免元数据污染缓存
      if (isKeywordField(k)) s = sanitizeKeywordValue(s);
      // v6.20.2：作者/年份字段缓存前先清洗
      if (isAuthorField(k)) s = sanitizeAuthorValue(s);
      if (isYearField(k)) s = normalizeYearValue(k, s);
      // v6.20.4：期刊字段缓存前先清洗
      if (isJournalField(k)) s = sanitizeJournalValue(k, s);
      if (s && isFieldValueValid(k, s, undefined, { baseInfo, referencesText })) clean[k] = s;
    }
    localStorage.setItem(key, JSON.stringify({ fields: clean, guardVer: TITLE_GUARD_VER, cacheVer: CACHE_VER, ts: Date.now() }));
  } catch { /* 配额超限忽略 */ }
}

/** 把提取结果逐字段写回表格（保护：单字段失败不影响其他）。只遍历实际提取的 effectiveFields。 */
async function writeFields(
  table: any,
  job: RecState,
  fields: Record<string, string>,
  effectiveFields: TargetField[],
  onlyEmpty: boolean,
  titlesTrusted: boolean,
  referencesText?: string,
  foreignSnippets?: string[]
): Promise<{ successCount: number; failCount: number; emptyCount: number; echoCount: number; existingCount: number; failedFields: string[]; clearedCount: number }> {
  let successCount = 0, failCount = 0, emptyCount = 0, echoCount = 0, existingCount = 0, clearedCount = 0;
  const failedFields: string[] = [];
  // v6.20.6：先读取表格里已有的"基础信息"/"文章信息"字段，作为后续校验的上下文
  //（用户说明中文题目/作者/年份/期刊/摘要/关键词由表格原生扩展从 baseInfo 生成，插件字段需要用它做参考）
  let tableBaseInfo = '';
  try {
    const rec = await table.getRecordById(job.recordId);
    tableBaseInfo = String(((rec.fields as any)['基础信息'] || (rec.fields as any)['文章信息']) ?? '').trim();
  } catch { /* ignore */ }
  for (const tf of effectiveFields) {
    try {
      const key = Object.keys(fields).find((k) => k.trim().toLowerCase() === tf.name.trim().toLowerCase());
      let v = key ? fields[key] : undefined;
      if (v == null) { emptyCount += 1; continue; }
      v = typeof v === 'string' ? v : String(v);
      // 兜底剥离模型推理标签（部分模型在字段值里夹带 think 标签，AI 层已剥过一次，这里再保一道）
      v = stripThinkTags(v);
      // v6.20.5：去掉模型返回里常见的"字段名："前缀和解释套话
      v = stripFieldNamePrefix(tf.name, v);
      // v6.18：写表前去重复片段（如"标题 标题"）
      v = removeRepeatedSegment(v);
      // 特殊字段归一化（如英文标题：没有英文字母 → 统一写"无"）
      v = normalizeSpecialFieldValue(tf.name, v);
      if (!v.trim()) { emptyCount += 1; continue; }
            // v6.20.1：description 可能是对象，统一转成文本
      const tfDesc = descToText(tf.description).trim();
      if (isDescriptionEcho(v, tfDesc)) { echoCount += 1; continue; }
      // v6.20：构造跨字段校验上下文（基础信息 + References + 同伴字段）
      const peerFields: Record<string, string> = {};
      for (const k of Object.keys(fields)) {
        if (k !== tf.name && fields[k]) peerFields[k] = String(fields[k]);
      }
      const extra = { baseInfo: tableBaseInfo || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '', peerFields };
      // v6.20.1：中文题目/中文标题字段若直接复制英文标题（含英文且无中文）→ 强制清空触发重提
      if (isChineseTitleField(tf.name) && /[a-zA-Z]/.test(v) && !/[\u4e00-\u9fa5]/.test(v)) { emptyCount += 1; continue; }
      if (!isFieldValueValid(tf.name, v, undefined, extra)) { emptyCount += 1; continue; }
      // v6.20：学术对话字段若与未来方向/关键发现/基础信息/核心论点高度重合 → 串味清空
      if (isAcademicDialogueField(tf.name) && looksLikeDialogueCrossTalk(tf.name, v, peerFields)) { emptyCount += 1; continue; }
      // v6.16.3：写表前最终兜底清洗，宁缺勿滥
      v = hardRejectGarbage(tf.name, v);
      // v6.16.6：关键词按分隔符切分后逐条过滤元数据片段
      if (isKeywordField(tf.name)) v = sanitizeKeywordValue(v);
      // v6.20.2：作者字段写表前强制清洗
      if (isAuthorField(tf.name)) v = sanitizeAuthorValue(v);
      // v6.20.2：年份字段写表前归一化
      if (isYearField(tf.name)) v = normalizeYearValue(tf.name, v);
      // v6.20.4：期刊字段写表前清洗（去掉卷期年份）
      if (isJournalField(tf.name)) v = sanitizeJournalValue(tf.name, v);
      if (isRelatedWorkField(tf.name)) v = sanitizeMonographRelatedWork(v, referencesText);
      // v6.18：命中其他记录标题片段 → 串味垃圾清空（基础信息字段除外）
      if (v && !isBaseInfoField(tf.name) && isLikelyForeignTitle(v, foreignSnippets || [])) v = '';
      if (!v.trim()) { emptyCount += 1; continue; }
      if (onlyEmpty) {
        const cur = (await table.getRecordById(job.recordId)).fields[tf.fieldId];
        const curStr = (Array.isArray(cur) ? cur.map((s: any) => s?.text ?? s ?? '').join('') : String(cur ?? '')).trim();
      // 已有"有效且可信"的内容才跳过：表格里未经防呆确认的标题"无"/引文串不算 → 允许用重提的正确标题覆盖
      const curExtra = { baseInfo: tableBaseInfo || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '' };
      const curValid = isFieldValueValid(tf.name, curStr, tfDesc, curExtra) && !(titleNeedsRecheck(tf.name, curStr) && !titlesTrusted);
      if (curValid) { existingCount += 1; continue; }
      }
      await table.setCellValue(tf.fieldId, job.recordId, v.trim());
      successCount += 1;
    } catch (e: any) {
      failCount += 1;
      failedFields.push(tf.name);
    }
  }
  // v6.13 洗刷残留：本次提取判定为无效的字段（值缺失/被防呆删除），如果表格里还留着
  // 旧一轮（旧版插件）写入的垃圾值（拒答话术/编造链接/元数据罗列/引文串），清空它。
  // 否则会出现"新逻辑删了值，但表格里旧垃圾没人擦"——导出 Excel 时旧垃圾原样带出。
  for (const tf of effectiveFields) {
    try {
      const tfDesc = descToText(tf.description).trim();
      const key = Object.keys(fields).find((k) => k.trim().toLowerCase() === tf.name.trim().toLowerCase());
      // v6.14：hasNew 必须是"有【有效】值"——缓存里存的拒答话术/元数据罗列虽非空，
      // 但会被写入校验拦下永远进不了表格；若把它们当"有值"跳过清理，旧垃圾就永远留在单元格里
      let hasNew = false;
      if (key != null && fields[key] != null) {
        const nv = normalizeSpecialFieldValue(tf.name, String(fields[key])).trim();
        const peerFields: Record<string, string> = {};
        for (const k2 of Object.keys(fields)) {
          if (k2 !== tf.name && fields[k2]) peerFields[k2] = String(fields[k2]);
        }
        hasNew = nv !== '' && isFieldValueValid(tf.name, nv, undefined, { baseInfo: tableBaseInfo || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '', peerFields });
      }
      if (hasNew) continue; // 本次有有效值已正常写入，无需清理
      const rec = await table.getRecordById(job.recordId);
      const cur = rec.fields[tf.fieldId];
      let curStr = (Array.isArray(cur) ? cur.map((s: any) => s?.text ?? s ?? '').join('') : String(cur ?? '')).trim();
      if (!curStr) continue;
      const cleanPeerFields: Record<string, string> = {};
      for (const k2 of Object.keys(fields)) {
        if (k2 !== tf.name && fields[k2]) cleanPeerFields[k2] = String(fields[k2]);
      }
      const cleanExtra = { baseInfo: tableBaseInfo || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '', peerFields: cleanPeerFields };
      // v6.20.1：关键词旧值也做清洗，清洗后变干净了则写回而不是清空
      if (isKeywordField(tf.name)) {
        const cleanedKw = sanitizeKeywordValue(curStr);
        if (cleanedKw && cleanedKw !== curStr) {
          await table.setCellValue(tf.fieldId, job.recordId, cleanedKw);
          clearedCount += 1;
          continue;
        }
      }
      // v6.20.1：中文题目/中文标题旧值若是纯英文（未翻译）→ 直接清空
      if (isChineseTitleField(tf.name) && /[a-zA-Z]/.test(curStr) && !/[\u4e00-\u9fa5]/.test(curStr)) {
        await table.setCellValue(tf.fieldId, job.recordId, '');
        clearedCount += 1;
        continue;
      }
      let curLooksGarbage = !isFieldValueValid(tf.name, curStr, tfDesc, cleanExtra)
        || (titleNeedsRecheck(tf.name, curStr) && !titlesTrusted)
        || !hardRejectGarbage(tf.name, curStr)
        || (isRelatedWorkField(tf.name) && !sanitizeMonographRelatedWork(curStr, referencesText));
      // v6.18：当前值非空且命中其他记录的标题片段 → 视为串味垃圾清空（基础信息字段除外）
      if (!curLooksGarbage && curStr && !isBaseInfoField(tf.name) && isLikelyForeignTitle(curStr, foreignSnippets || [])) {
        curLooksGarbage = true;
      }
      if (!curLooksGarbage) continue; // 旧值合法（如英文标题的"无"、用户手工填的正确值）→ 不动
      await table.setCellValue(tf.fieldId, job.recordId, '');
      clearedCount += 1;
    } catch { /* 清理失败不影响主流程 */ }
  }
  // v6.16.6：同义字段回填——若面板里有"中文题目"字段但值为空，"中文标题"有有效值，则把中文标题复制给中文题目
  const titleCnField = effectiveFields.find((f) => f.name.trim() === '中文题目');
  const titleCnAltField = effectiveFields.find((f) => f.name.trim() === '中文标题');
  if (titleCnField && titleCnAltField) {
    try {
      const rec = await table.getRecordById(job.recordId);
      const cur = rec.fields[titleCnField.fieldId];
      const curStr = (Array.isArray(cur) ? cur.map((s: any) => s?.text ?? s ?? '').join('') : String(cur ?? '')).trim();
      if (!curStr) {
        const altKey = Object.keys(fields).find((k) => k.trim().toLowerCase() === titleCnAltField.name.trim().toLowerCase());
        const altV = altKey ? fields[altKey] : undefined;
        const altS = altV == null ? '' : String(altV).trim();
        const altDesc = descToText(titleCnAltField.description).trim();
        if (altS && isFieldValueValid(titleCnAltField.name, altS, altDesc, { baseInfo: tableBaseInfo || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '', peerFields: {} })) {
          await table.setCellValue(titleCnField.fieldId, job.recordId, altS);
          successCount += 1;
        }
      }
    } catch { /* 回填失败不影响主流程 */ }
  }
  // v6.16.6：同义字段回填——"研究目的"为空时回填"研究目标"的有效值
  const goalField = effectiveFields.find((f) => f.name.trim() === '研究目的');
  const goalAltField = effectiveFields.find((f) => f.name.trim() === '研究目标');
  if (goalField && goalAltField) {
    try {
      const rec = await table.getRecordById(job.recordId);
      const cur = rec.fields[goalField.fieldId];
      const curStr = (Array.isArray(cur) ? cur.map((s: any) => s?.text ?? s ?? '').join('') : String(cur ?? '')).trim();
      if (!curStr) {
        const altKey = Object.keys(fields).find((k) => k.trim().toLowerCase() === goalAltField.name.trim().toLowerCase());
        const altV = altKey ? fields[altKey] : undefined;
        const altS = altV == null ? '' : String(altV).trim();
        const goalAltDesc = descToText(goalAltField.description).trim();
        if (altS && isFieldValueValid(goalAltField.name, altS, goalAltDesc, { baseInfo: tableBaseInfo || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '' })) {
          await table.setCellValue(goalField.fieldId, job.recordId, altS);
          successCount += 1;
        }
      }
    } catch { /* 回填失败不影响主流程 */ }
  }
  return { successCount, failCount, emptyCount, echoCount, existingCount, failedFields, clearedCount };
}

export default function App() {
  const [tableMetaList, setTableMetaList] = useState<ITableMeta[]>([]);
  const [tableId, setTableId] = useState<string>();
  const [attachFieldId, setAttachFieldId] = useState<string>();
  const [attachFields, setAttachFields] = useState<{ label: string; value: string }[]>([]);
  const [targetFields, setTargetFields] = useState<TargetField[]>([]);
  // v6.30.0：用户勾选要提取的字段；null = 全部（默认）。空集视为全部。
  const [selectedFieldIds, setSelectedFieldIds] = useState<Set<string> | null>(null);
  const [provider, setProvider] = useState<ProviderId>('siliconflow');
  const [apiKey, setApiKey] = useState('');
  // v6.31.0：每个平台独立保存 Key + 模型，切换平台自动带出对应密钥
  const [providerKeys, setProviderKeys] = useState<Record<string, { apiKey: string; model: string }>>({});
  const [model, setModel] = useState(PROVIDERS.siliconflow.models[0]);
  // 自定义 OpenAI 兼容接口配置
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customModel, setCustomModel] = useState('');
  // 请求并发数：TPM 配额低时调小，speed trade-off
  const [concurrency, setConcurrency] = useState<number>(3);
  // 解析字符数统计（调试用）
  const [parsedChars, setParsedChars] = useState<number | null>(null);
  // 最近一次解析的文本质量诊断 + 样本（调试用）
  const [textQuality, setTextQuality] = useState<TextQuality | null>(null);
  // 最近一次 AI 对每个字段的返回值详情（调试用）
  const [aiReturnPreview, setAiReturnPreview] = useState<string>('');
  // 提取模式：all=全部一次（实测最快但字段多易稀释注意力）/ chunk=每批5个 / single=单字段逐个（最准）
  // v6.24.1 默认改 chunk（分批）：v6.24 本地快速通道已秒回确定性字段，剩余字段走分批模式轮数少 5 倍；
  // 准确性由现有的 needsRetry 精读重试 + 写表校验层兜底（无效值/占位符/编造话术会自动再走 single 精读）
  const [extractMode, setExtractMode] = useState<ExtractMode>('chunk');
  // 解析字数上限：越小单次 AI 调用越快、越省额度；0=智能分段（不限字数，自动切段补漏）
  const [parseLimit, setParseLimit] = useState<number>(150000);
  // 仅补提空字段：默认不勾选（正常提取应为全量提取；需要增量补漏时用户自己勾选）
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  // 已提取判定阈值：有内容的目标字段数 ≥ 阈值即视为"已提取过"，批量时整行跳过；0 = 不跳过
  // v6.14 默认改 0：阈值 1 会让"重跑修复"静默跳过已有内容的行（旧垃圾原样留在表里），用户以为跑了其实没跑
  const [skipThreshold, setSkipThreshold] = useState<number>(0);
  // 强制重新提取：忽略本地缓存（用于覆盖错误结果）
  const [forceRefresh, setForceRefresh] = useState(false);
  // 后台预提取进行中（只缓存不写字段）
  const [prerunning, setPrerunning] = useState(false);
  const [running, setRunning] = useState(false);
  const [recs, setRecs] = useState<RecState[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  // v6.23：扫描件 OCR 兜底——拦截待确认任务（纯扫描 PDF 无文本层时触发）
  const ocrPendingRef = useRef<{ resolve: (v: boolean) => void } | null>(null);
  const [ocrPrompt, setOcrPrompt] = useState<{ recordName: string; pages: number; visionModel: string } | null>(null);
  // v6.25.0：运行日志（调试阶段全链路可见）
  const [runLog, setRunLog] = useState<string[]>([]);
  const logRef = useRef<HTMLDivElement | null>(null);
  // v6.26.3：连接测试状态与结果
  const [testing, setTesting] = useState(false);
  const [testResults, setTestResults] = useState<{ ok: boolean; steps: { name: string; ok: boolean; detail: string; ms: number }[] } | null>(null);
  useEffect(() => {
    setTraceHook((line) => setRunLog((prev) => [...prev.slice(-199), line]));
    return () => setTraceHook(null);
  }, []);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [runLog]);


  // 初始化：加载表列表与保存的配置
  useEffect(() => {
    Promise.all([bitable.base.getTableMetaList(), bitable.base.getSelection()])
      .then(([metaList, sel]) => {
        setTableMetaList(metaList);
        const tid = sel?.tableId || metaList[0]?.id;
        setTableId(tid);
        loadTableConfig(tid);
      })
      .catch((e) => Toast.error({ content: `初始化失败：${String(e)}` }));
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      let savedProvider: ProviderId = 'siliconflow';
      if (saved.provider && PROVIDERS[saved.provider as ProviderId]) {
        savedProvider = saved.provider as ProviderId;
        setProvider(savedProvider);
      }
      if (saved.apiKey) setApiKey(saved.apiKey);
      // v6.31.0：恢复分平台存储的 keys（含旧版单 Key 配置迁移：旧 apiKey/model 归入当时的 provider）
      if (saved.providerKeys && typeof saved.providerKeys === 'object') {
        const migrated: Record<string, { apiKey: string; model: string }> = { ...saved.providerKeys };
        if (saved.apiKey && saved.provider && !migrated[saved.provider]) {
          migrated[saved.provider] = { apiKey: saved.apiKey, model: saved.model || '' };
        }
        setProviderKeys(migrated);
      } else if (saved.apiKey && saved.provider) {
        setProviderKeys({ [saved.provider]: { apiKey: saved.apiKey, model: saved.model || '' } });
      }
      // v6.25.1：模型必须随 provider 走——恢复配置时强制校验模型属于该 provider 的列表，
      // 不属于就直接落回该平台默认模型。此前截图出现过「平台=DeepSeek 官方，模型仍停留
      // 硅基流动 GLM-5.3-Flash」的错配组合，请求必然 404/400。
      if (saved.model) {
        if (savedProvider === 'custom') {
          setModel(saved.model);
        } else {
          const list = PROVIDERS[savedProvider].models;
          setModel(list.includes(saved.model) ? saved.model : list[0]);
        }
      } else {
        setModel(PROVIDERS[savedProvider].models[0]);
      }
      if (saved.customBaseUrl) setCustomBaseUrl(saved.customBaseUrl);
      if (saved.customModel) setCustomModel(saved.customModel);
      if (saved._cfgVer === CFG_VER && typeof saved.concurrency === 'number') setConcurrency(saved.concurrency);
      // 旧版本配置（_cfgVer !== CFG_VER）不恢复 onlyEmpty，让它回到默认"不勾选"
      if (saved._cfgVer === CFG_VER && typeof saved.onlyEmpty === 'boolean') setOnlyEmpty(saved.onlyEmpty);
    } catch { /* ignore */ }
  }, []);

  /** 读取某张表：附件字段列表 + 所有文本字段（作为提取目标，字段名+描述即提示词） */
  const loadTableConfig = useCallback(async (tid?: string) => {
    if (!tid) return;
    try {
      const table = await bitable.base.getTableById(tid);
      const metas: IFieldMeta[] = await table.getFieldMetaList();
      const atts = metas
        .filter((m) => m.type === FieldType.Attachment)
        .map((m) => ({ label: m.name, value: m.id }));
      setAttachFields(atts);
      if (atts.length && !atts.find((a) => a.value === attachFieldId)) {
        setAttachFieldId(atts[0].value);
      }
      // 目标字段 = 所有“文本”类型字段（字段描述即用户的提示词）
      const targets: TargetField[] = metas
        .filter((m) => m.type === FieldType.Text && m.id !== attachFieldId)
        .map((m) => ({
          name: m.name,
          fieldId: m.id,
          description: descToText((m as any).description).trim(),
        }))
        .filter((f) => f.name);
      setTargetFields(targets);
    } catch { /* ignore */ }
  }, [attachFieldId]);

  const onTableChange = (tid: string) => {
    setTableId(tid);
    setAttachFieldId(undefined);
    setTargetFields([]);
    loadTableConfig(tid);
  };

  const saveCfg = (p: ProviderId, k: string, m: string, oe: boolean) => {
    // v6.31.0：把当前平台的 Key+模型 并入 providerKeys 快照，其他平台的保留不动
    const nextKeys: Record<string, { apiKey: string; model: string }> = {
      ...providerKeys,
      [p]: { apiKey: k, model: m },
    };
    if (p === 'custom') {
      nextKeys['custom'] = { apiKey: k, model: customModel || m };
    }
    setProviderKeys(nextKeys);
    const payload: any = {
      provider: p, apiKey: k, model: m, onlyEmpty: oe, concurrency,
      providerKeys: nextKeys, _cfgVer: CFG_VER,
    };
    if (p === 'custom') {
      payload.customBaseUrl = customBaseUrl;
      payload.customModel = customModel;
    }
    localStorage.setItem(LS_KEY, JSON.stringify(payload));
  };

  // 单条记录处理：缓存命中则秒出；否则 下载→解析→AI提取→（可选）写回→缓存
  const processJob = useCallback(async (
    job: RecState,
    table: any,
    ac: AbortController,
    opts: {
      write: boolean; useCache: boolean; forceRefresh: boolean;
      effectiveFields: TargetField[]; extractMode: ExtractMode; parseLimit: number;
      onlyEmpty: boolean; onlyFields?: TargetField[]; provider: ProviderId; apiKey: string; model: string;
      concurrency: number;
      _retried?: boolean; // v6.14：网络错误自动重试标记（防无限重试）
      foreignSnippets?: string[]; // v6.18：跨记录标题片段，用于识别串味垃圾
    }
  ) => {
    const setState = (patch: Partial<RecState>) =>
      setRecs((prev) => prev.map((r) => (r.recordId === job.recordId ? { ...r, ...patch } : r)));
    const key = cacheKey(job.recordId, job.token);
    // v6.26.5：本篇费用累计器（下载→解析→Files/OCR→提取→精读重试 全部计入）
    const cost = createCostTracker();
    trace(`▶ ${job.name}：开始处理（${opts.write ? '批量提取' : '后台预提取'}，模型 ${opts.model}）`);
    // 1) 缓存命中 → 完整命中秒出；部分命中（如旧版快速模式只缓存了核心字段）→ 只补提缺失字段
    let partialCached: Record<string, string> | null = null;
    let partialMissing: TargetField[] | null = null;
    if (opts.useCache && !opts.forceRefresh) {
      const entry = getCache(key);
      const cached: Record<string, string> = entry?.fields ?? {};
      // 标题防呆：旧版缓存（guardVer 低于当前）里的标题"无"/引文串可能是 AI 敷衍写入的，未经过精读确认 → 视为缺失，复核一次
      const titlesTrusted = !!entry && entry.guardVer >= TITLE_GUARD_VER;
      const missing = opts.effectiveFields.filter((f) => {
        const k = Object.keys(cached).find((ck) => ck.trim().toLowerCase() === f.name.trim().toLowerCase());
        const v = k ? cached[k] : undefined;
        if (!isFieldValueValid(f.name, v, f.description, { baseInfo: cached['基础信息'] || cached['文章信息'] || '', referencesText: '' })) return true;
        if (!titlesTrusted && titleNeedsRecheck(f.name, v)) return true;
        return false;
      });
      // 完整命中：所有字段都有效且可信 → 秒出
      if (missing.length === 0) {
        if (opts.write) {
          const w = await writeFields(table, job, cached, opts.effectiveFields, opts.onlyEmpty, titlesTrusted, '', opts.foreignSnippets);
          const parts = [`写入 ${w.successCount}/${opts.effectiveFields.length}`];
          if (w.emptyCount) parts.push(`AI未给 ${w.emptyCount}`);
          if (w.existingCount) parts.push(`已有跳过 ${w.existingCount}`);
          if (w.failCount) parts.push(`失败 ${w.failCount}`);
          setState({ status: 'done', message: `缓存秒出 · ${parts.join('，')}`, successCount: w.successCount, failCount: w.failCount });
        } else {
          setState({ status: 'done', message: '已缓存（点“开始批量提取”即可秒出）', successCount: opts.effectiveFields.length });
        }
        return;
      }
      // 部分命中：记住旧缓存，稍后只补提缺失字段
      partialCached = cached;
      partialMissing = missing;
    }
    // 2) 全量流水线
    try {
      // ===== 阶段 1：下载附件 =====
      const dlT0 = Date.now();
      setState({ status: 'downloading', message: '下载附件…' });
      trace(`▷ ${job.name}：开始下载附件`);
      const urls = await table.getCellAttachmentUrls([job.token as string], attachFieldId, job.recordId);
      if (!urls?.length) throw new Error('获取附件链接失败');
      const blob = await (await fetch(urls[0])).blob();
      trace(`▷ ${job.name}：附件下载完成 ${((blob.size || 0) / 1024 / 1024).toFixed(2)} MB / ${((Date.now() - dlT0) / 1000).toFixed(1)}s，类型 ${blob.type || '未知'}`);
      // ===== v6.29.0：非 PDF 附件分流（Word/图片/文本/RTF/ODT） =====
      const kind = detectDocKind(job.name, blob.type || '');
      let workTextFromNonPdf = '';
      // ===== 阶段 2：解析 PDF（含整档看门狗，卡死自动转 OCR） =====
      let skipFastChannel = false;
      if (kind !== 'pdf') {
        let handled = false;
        try {
          if (kind === 'docx') {
            setState({ status: 'parsing', message: '解析 Word 文档（.docx）…' });
            const { text: docxText } = await parseDocx(await blob.arrayBuffer());
            workTextFromNonPdf = docxText;
            handled = true;
          } else if (kind === 'odt') {
            setState({ status: 'parsing', message: '解析 OpenDocument（.odt）…' });
            const { text: odtText } = await parseOdt(await blob.arrayBuffer());
            workTextFromNonPdf = odtText;
            handled = true;
          } else if (kind === 'rtf') {
            setState({ status: 'parsing', message: '解析 RTF 文档…' });
            workTextFromNonPdf = parseRtf(await blob.text());
            handled = true;
          } else if (kind === 'text') {
            setState({ status: 'parsing', message: '读取文本文件…' });
            const raw = await blob.text();
            workTextFromNonPdf = /<html|<!doctype html|<body/i.test(raw.slice(0, 2000)) ? parseHtmlText(raw) : raw;
            handled = true;
          } else if (kind === 'image') {
            // 图片：直接交视觉模型转录（每张图一次调用），或 DeepSeek Files（图片也可上传）
            setState({ status: 'parsing', message: '图片识别中…' });
            const visionModel = pickVisionModel({ provider: opts.provider, apiKey: opts.apiKey, model: opts.model }, opts.model) || opts.model;
            const dataUrl = imageToDataUrl(await blob.arrayBuffer(), blob.type || 'image/png');
            const t = await transcribeImage(dataUrl, { provider: opts.provider, apiKey: opts.apiKey, model: visionModel }, ac.signal, cost);
            workTextFromNonPdf = t;
            handled = true;
          } else if (kind === 'doc') {
            throw new Error('旧版 .doc 二进制格式浏览器无法直接解析；请用 Word/WPS 另存为 .docx 后重新上传');
          } else {
            throw new Error(`不支持的附件类型：${job.name}（当前支持 PDF/DOCX/ODT/RTF/TXT/MD/HTML/图片）`);
          }
        } catch (err: any) {
          if (err?.name === 'AbortError') throw err;
          setState({ status: 'error', message: `[${APP_VER}] ${job.name}：${String(err?.message || err).slice(0, 300)}`, failCount: 1, failedFields: [] });
          trace(`✗ ${job.name}：非 PDF 附件处理失败：${String(err?.message || err).slice(0, 160)}`);
          return;
        }
        if (handled && workTextFromNonPdf) {
          trace(`▷ ${job.name}：${kind.toUpperCase()} 文本就绪（${workTextFromNonPdf.length.toLocaleString()} 字符）`);
        } else {
          throw new Error(`${job.name}：${kind} 附件解析结果为空`);
        }
      }
      // ===== PDF 主路径继续 =====
      if (kind === 'pdf') setState({ status: 'parsing', message: '解析 PDF…' });
      const buf = await blob.arrayBuffer();
      // v6.23.2：pdf.js 会把传入的 ArrayBuffer 转移给 Worker（detach），
      // 之后 buf 就废了。这里克隆两份各用各的：parsePdf / OCR 渲染。
      // （v6.23.0~6.23.1 的 "Cannot perform ArrayBuffer.prototype.slice on a detached ArrayBuffer" 崩溃根因）
      const parseBuf = buf.slice(0);   // 喂给 parsePdf（会被 detach）
      const mainBuf = buf;             // 喂给 OCR 渲染（内部再做 data.slice(0) 克隆，自身不 detach）
      // v6.24.4：解析阶段接入中止信号 + 页级进度；v6.25.0 追加整档看门狗
      const parseState = { msg: '解析 PDF…' };
      const parseTimer = setInterval(() => {
        setState({ status: 'parsing', message: `${parseState.msg}（单页卡住超 15 秒会自动跳过）` });
      }, 3000);
      let text: string, pages: number, truncated: boolean;
      let parseFatal = false; // 看门狗触发/文档打开失败等致命解析错误
      if (kind !== 'pdf') {
        // v6.29.0：非 PDF 附件——文本已在上面解析好，跳过 pdf.js
        text = workTextFromNonPdf;
        pages = 1;
        truncated = false;
      } else {
      try {
        trace(`▷ ${job.name}：开始本地解析 PDF（pdf.js）`);
        // 整档看门狗：pdf.js 在跨域 iframe 的假 Worker 模式下可能整体挂起且不起任何定时器回调，
        // 这里用独立的轻量确认循环检测"进度 90 秒无变化"→ 判定卡死，中断解析转 OCR
        const wd = { lastTick: Date.now(), lastPage: 0, fired: false };
        const wdTimer = setInterval(() => {
          const idleMs = Date.now() - wd.lastTick;
          if (idleMs > 90000 && !wd.fired) {
            wd.fired = true;
            trace(`⚠ 解析看门狗：进度已 ${((Date.now() - wd.lastTick) / 1000).toFixed(0)}s 无变化（停在 ${wd.lastPage || '第 1 页前'}），判定 pdf.js 卡死`);
          }
        }, 5000);
        const tickWd = (p: number) => { wd.lastTick = Date.now(); wd.lastPage = p; };
        try {
          ({ text, pages, truncated } = await parsePdf(parseBuf, {
            maxChars: opts.parseLimit || 100000000,
            signal: ac.signal,
            onProgress: (p, total) => {
              tickWd(p);
              parseState.msg = `解析 PDF：第 ${p}/${total} 页`;
            },
          }));
        } finally {
          clearInterval(wdTimer);
        }
        trace(`▷ ${job.name}：本地解析完成 ${pages} 页 / ${text.length.toLocaleString()} 字符${truncated ? '（已截断）' : ''}`);
      } catch (e: any) {
        if (e?.name === 'AbortError') throw e;
        parseFatal = true;
        text = ''; pages = 0; truncated = false;
        trace(`⚠ ${job.name}：本地解析失败：${String(e?.message || e).slice(0, 160)} → 转入 OCR 兜底`);
      } finally { clearInterval(parseTimer); }
      }
      if (kind !== 'pdf') skipFastChannel = kind === 'image' || (workTextFromNonPdf || '').trim().length < 3000;
      // v6.26.0：文本层为空 → 不再逐页 OCR 兜底。DeepSeek 官方直接走 Files API（服务端解析，扫描件也吃）；
      // 硅基流动自动选中免费 OCR 模型全自动转录；其余平台仍弹一次确认。
      // ===== 阶段 3：扫描件/解析失败兜底 =====
      let workText = text;
      let ocrUsed = false;
      if (kind !== 'pdf') {
        // 非 PDF：文本已就绪，跳过所有 PDF 兜底分支
      } else if (parseFatal || workText.trim().length < 50) {
        if (!parseFatal) trace(`▷ ${job.name}：文本层仅 ${workText.trim().length} 字符，判定为扫描件/无文本层 PDF`);
        // DeepSeek 官方：PDF 原文件直接上传，服务端解析（原生支持扫描件），跳过逐页 OCR
        if (opts.provider === 'deepseek') {
          setState({ status: 'generating', message: 'DeepSeek 文件解析：上传 PDF 由服务端直读（扫描件可用）…' });
          try {
            const { text: dsText, pages: dsPages } = await deepseekFileRead(mainBuf, { provider: opts.provider, apiKey: opts.apiKey, model: opts.model }, ac.signal, cost);
            if (dsText.trim().length < 50) throw new Error('Files API 转录结果为空');
            workText = dsText;
            ocrUsed = true;
            setState({ status: 'generating', message: `DeepSeek 直读完成（约 ${dsPages} 页），继续 AI 提取` });
          } catch (e: any) {
            if (e?.name === 'AbortError') throw e;
            const fallbackMsg = String(e?.message || e).slice(0, 180);
            trace(`⚠ ${job.name}：DeepSeek 直读失败（${fallbackMsg}），回退到逐页视觉转录兜底`);
            setState({ status: 'generating', message: `DeepSeek 直读失败（${fallbackMsg}），已自动回退 OCR 兜底` });
            const visionModel = pickVisionModel({ provider: opts.provider, apiKey: opts.apiKey, model: opts.model }, opts.model) || opts.model;
            const { text: ocrText, pages: ocrTotal, failPages } = await ocrPdfPages(mainBuf, { provider: opts.provider, apiKey: opts.apiKey, model: visionModel }, ac.signal, (p, total) => {
              setState({ status: 'generating', message: `直读失败已回退 · OCR 兜底：${visionModel} 转录第 ${p}/${total} 页…` });
            }, opts.concurrency);
            trace(`▷ ${job.name}：OCR 兜底完成 ${ocrTotal} 页（失败 ${failPages}）/ ${(ocrText.length / 10000).toFixed(1)} 万字符`);
            if (ocrText.trim().length < 50) throw new Error(`DeepSeek 直读与 OCR 兜底均失败：${String(e?.message || e).slice(0, 120)}`);
            workText = ocrText;
            ocrUsed = true;
          }
        } else {
          const visionModel = pickVisionModel({ provider: opts.provider, apiKey: opts.apiKey, model: opts.model }, opts.model);
          if (!visionModel) {
            throw new Error('PDF 无文本层（纯扫描件），且当前平台没有已知的 OCR/视觉模型。请在模型列表中选择一个 OCR 或 Vision 模型后重试。');
          }
          // v6.26.0：三家平台扫描件全部自动处理，不再弹窗打断——
          // 硅基流动：免费 OCR 专用模型逐页转录；Kimi：k3.1-pro 原生视觉直接看图（无需单独 OCR 模型）；
          // DeepSeek 走不到这里（上方 Files API 分支）。仅自定义平台（模型能力未知）保留人工确认。
          const freeAuto = opts.provider !== 'custom';
          if (!freeAuto) {
            trace(`▷ ${job.name}：等待用户确认 OCR（模型 ${visionModel}）`);
            setState({ status: 'parsing', message: `⚠ 等待确认：检测到扫描件，请在上方橙色横幅点击「开始 OCR 转录」或「跳过该记录」` });
            const goOn = await new Promise<boolean>((resolve) => {
              ocrPendingRef.current = { resolve };
              setOcrPrompt({ recordName: job.name, pages: 0, visionModel });
            });
            setOcrPrompt(null);
            ocrPendingRef.current = null;
            if (!goOn) throw new Error('已按用户选择跳过该扫描件');
          }
          setState({ status: 'generating', message: `OCR 兜底：${visionModel.split('/').pop()} 逐页转录中…` });
          const ocrT0 = Date.now();
          // mainBuf 本体未被 parsePdf detach，OCR 渲染内部会再做克隆，双重保险
          const { text: ocrText, pages: ocrTotal, failPages } = await ocrPdfPages(mainBuf, { provider: opts.provider, apiKey: opts.apiKey, model: visionModel }, ac.signal, (p, total) => {
            setState({ status: 'generating', message: `OCR 兜底：${visionModel.split('/').pop()} 转录第 ${p}/${total} 页…` });
          }, opts.concurrency);
          trace(`▷ ${job.name}：OCR 完成 ${ocrTotal} 页（失败 ${failPages}）/ ${((Date.now() - ocrT0) / 1000).toFixed(1)}s / ${(ocrText.length / 10000).toFixed(1)} 万字符`);
          setState({ status: 'generating', message: `OCR 完成：${ocrTotal} 页（失败 ${failPages}），继续 AI 提取` });
          if (ocrText.trim().length < 50) throw new Error(`OCR 转录结果为空（${ocrTotal} 页，失败 ${failPages}），可能 OCR 模型不可用或图像无法解析`);
          workText = ocrText;
          ocrUsed = true;
        }
      }
      trace(`▷ ${job.name}：文本就绪（${ocrUsed ? 'OCR 转录' : '原生文本层'}，${workText.length.toLocaleString()} 字符），开始字段提取`);
      setParsedChars(workText.length);
      const quality = assessTextQuality(workText);
      setTextQuality(quality);
      if (!quality.ok) {
        // v6.23：OCR 转录的文本不做质量拦截（OCR 文本特征与原生文本层不同，可能出现误杀）；仅原生文本层才拦截
        if (!ocrUsed && !skipFastChannel && kind === 'pdf') {
          setState({ status: 'error', message: `PDF 解析文本质量异常，已停止。${quality.reason}` });
          return;
        }
      }
      // 本次实际要提取的字段 =（缓存缺失 ∪ 全量）∩（仅补提模式的空字段子集）
      let extractList = partialMissing ?? opts.effectiveFields;
      if (opts.onlyFields?.length) {
        const allow = new Set(opts.onlyFields.map((f) => f.fieldId));
        extractList = extractList.filter((f) => allow.has(f.fieldId));
      }
      if (!extractList.length) {
        // 缓存与表格已有内容已覆盖本次要提的字段 → 直接写回收尾
        if (opts.write) {
          const preEntry = getCache(key);
          const w = await writeFields(table, job, partialCached ?? {}, opts.effectiveFields, opts.onlyEmpty, !!preEntry && preEntry.guardVer >= TITLE_GUARD_VER, '', opts.foreignSnippets);
          setState({ status: 'done', message: `无缺失字段，写入 ${w.successCount}/${opts.effectiveFields.length}`, successCount: w.successCount });
        } else {
          setState({ status: 'done', message: '无缺失字段', successCount: 0 });
        }
        return;
      }

      // ===== v6.24 本地快速通道（零 AI 调用）=====
      // Kimi 插件秒出（本地 PDF 解析直读）；此前插件每次都调 AI（单字段精读要 8 轮请求，10+ 分钟）。
      // 现：先用 pdf.js 文本层 + frontMatter/References 结构化解析直接回填确定性字段（题目/作者/年份/期刊/英文题目/摘要/关键词/相关文献/基础信息），
      // 全部命中 → 零 AI 调用秒出；部分命中 → 只把剩余字段交给 AI 提取。
      // 置信门槛：文本层 ≥3000 有效字符（OCR 文本也可用，但质量门槛同 native）。
      const fastStartedAt = Date.now();
      const fmFast = extractFrontMatter(workText);
      const refBlockFast = extractReferencesBlock(workText);
      if (!skipFastChannel && workText.trim().length >= 3000 && extractList.length <= 12) {
        trace(`[快速通道] 本地 frontMatter 解析：题目${fmFast.titleCn ? '✓' : '✗'} 英文题${fmFast.titleEn ? '✓' : '✗'} 作者${fmFast.authors ? '✓' : '✗'} 年份${fmFast.year ? '✓' : '✗'} 期刊${fmFast.journal ? '✓' : '✗'} 摘要${fmFast.abstract ? '✓' : '✗'} 关键词${fmFast.keywords ? '✓' : '✗'} References${refBlockFast ? '✓' : '✗'}`);
        const fastFilled: Record<string, string> = {};
        // frontMatter 字段 → 表字段 映射（含中英文题目互译场景：中文题目由英文翻译由 AI 负责，这里只在 frontMatter 已带中文时直接回填）
        for (const tf of extractList) {
          const desc = descToText(tf.description).trim();
          let v = '';
          if (isTitleField(tf.name) && !isEnglishTitleField(tf.name)) {
            // 中文题目/普通标题：frontMatter 的 titleCn 优先（已解析的中文名）；纯中文文献 titleCn 即原题
            v = fmFast.titleCn || '';
            if (!v && isChineseTitleField(tf.name) && fmFast.titleEn) v = ''; // 中文题目需要翻译 → 交给 AI
            if (!v && !isChineseTitleField(tf.name) && fmFast.titleEn) v = ''; // 普通标题字段中文语境优先中文标题
          } else if (isEnglishTitleField(tf.name)) {
            v = fmFast.titleEn || '无';
            if (!fmFast.titleEn && !fmFast.titleCn) v = ''; // 连中文标题都解析不出 → 文本层太差，交 AI
          } else if (isAuthorField(tf.name)) {
            v = fmFast.authors || '';
          } else if (isYearField(tf.name)) {
            v = fmFast.year || '';
          } else if (isJournalField(tf.name)) {
            v = fmFast.journal || (refBlockFast ? '' : '无'); // 期刊找不到且无 References → 可能是专著，仍交 AI 确认
            if (!fmFast.journal) v = '';
          } else if (isAbstractField(tf.name) && fmFast.abstract && !looksLikeFabrication(fmFast.abstract)) {
            v = fmFast.abstract.slice(0, 600);
          } else if (isKeywordField(tf.name) && fmFast.keywords) {
            v = fmFast.keywords.slice(0, 300);
          } else if (isRelatedWorkField(tf.name) && refBlockFast && refBlockFast.length >= 20) {
            const lines = refBlockFast.split(/\r?\n/).map((x) => x.trim()).filter((x) => x.length >= 15);
            if (lines.length >= 1) {
              let pick = '';
              for (const item of lines) {
                const next = pick ? pick + '\n' + item : item;
                if (next.length > 1000) break;
                pick = next;
                if (pick.split(/\r?\n/).length >= 3) break;
              }
              v = pick;
            }
          } else if (isBaseInfoFieldName(tf.name)) {
            const parts: string[] = [];
            if (fmFast.titleCn) parts.push(`《${fmFast.titleCn}》`);
            if (fmFast.titleEn) parts.push(fmFast.titleEn);
            if (fmFast.authors) parts.push(`${fmFast.authors} 著`);
            if (fmFast.journal) parts.push(`发表于 ${fmFast.journal}`);
            if (fmFast.year) parts.push(`${fmFast.year} 年`);
            if (fmFast.doi) parts.push(`DOI: ${fmFast.doi}`);
            if (fmFast.abstract) parts.push(`摘要：${fmFast.abstract.slice(0, 500)}`);
            if (fmFast.keywords) parts.push(`关键词：${fmFast.keywords}`);
            if (parts.length >= 3) v = parts.filter(Boolean).join('，');
          }
          if (v) {
            v = stripFieldNamePrefix(tf.name, stripThinkTags(v)).trim();
            // 快速通道结果也必须过有效性校验（宁缺勿滥，不合格就留给 AI）
            if (v && isFieldValueValid(tf.name, v, desc, { baseInfo: '', referencesText: refBlockFast || '' })) {
              fastFilled[tf.name] = v;
            }
          }
        }
        const fastKeys = Object.keys(fastFilled);
        if (fastKeys.length) {
          trace(`[快速通道] 本地回填 ${fastKeys.length} 字段：${fastKeys.join('、')}`);
          // 快速通道结果写入主 fields 集合并缓存（guardVer 直接信任：本地解析不涉及 AI 编造）
          setCache(key, fastFilled);
          // 把已填好的字段从 extractList 中剔除，仅让 AI 提剩余
          const fastSet = new Set(fastKeys);
          extractList = extractList.filter((f) => !fastSet.has(f.name));
          if (!extractList.length) {
            const fastElapsed = Math.round((Date.now() - fastStartedAt) / 1000);
            if (opts.write) {
              const w = await writeFields(table, job, fastFilled, opts.effectiveFields, opts.onlyEmpty, true, refBlockFast || '', opts.foreignSnippets);
              setState({ status: 'done', message: `[${APP_VER}] 本地解析秒出 ${w.successCount}/${opts.effectiveFields.length} 字段（零 AI 调用·${fastElapsed} 秒）${w.emptyCount ? `，AI未给 ${w.emptyCount}` : ''}${w.failCount ? `，失败 ${w.failCount}` : ''}`, successCount: w.successCount, failCount: w.failCount });
            } else {
              setState({ status: 'done', message: `[${APP_VER}] 本地解析完成（${fastKeys.length} 字段·零 AI·${fastElapsed} 秒）`, successCount: fastKeys.length });
            }
            return;
          }
          setState({ status: 'generating', message: `本地解析已填 ${fastKeys.length} 字段（题目/作者/年份等），剩余 ${extractList.length} 字段交给 AI…` });
        }
      }
      // ===== 快速通道结束 =====

      setState({ status: 'generating', message: `${partialCached ? `缓存补提缺失 ${extractList.length} 字段 · ` : `本次提取 ${extractList.length} 字段 · `}AI 生成中（${pages} 页 / ${workText.length.toLocaleString()} 字符${ocrUsed ? '，OCR 转录' : truncated ? '，已截断' : ''}）` });
      const startedAt = Date.now();
      let segInfo = '';
      const timer = setInterval(() => {
        const sec = Math.round((Date.now() - startedAt) / 1000);
        setState({ status: 'generating', message: `AI 生成中${segInfo ? `（${segInfo}）` : ''} · 已 ${sec} 秒 · 详见下方运行日志` });
      }, 3000);
      let extractResult: ExtractResult;
      try {
        extractResult = await extractFieldsAuto(workText, extractList, { provider: opts.provider, apiKey: opts.apiKey, model: opts.model }, ac.signal, opts.extractMode, (i, n) => { segInfo = `第 ${i}/${n} 段`; }, opts.concurrency, cost);
      } finally { clearInterval(timer); }
      const fields = extractResult.fields;
      const referencesText = extractResult.referencesText;
      let raws = extractResult.raws;
      trace(`[提取] AI 阶段结束：拿到 ${Object.keys(fields).length}/${extractList.length} 字段（${((Date.now() - startedAt) / 1000).toFixed(1)}s）`);
      // v6.20.6：精读/写表前读取表格里已有的 baseInfo，用于校验上下文
      let tableBaseInfoForJob = '';
      try {
        const rec = await table.getRecordById(job.recordId);
        tableBaseInfoForJob = String(((rec.fields as any)['基础信息'] || (rec.fields as any)['文章信息']) ?? '').trim();
      } catch { /* ignore */ }
      // 特殊字段归一化：英文标题没有英文字母（纯中文/中文书名）→ 统一写"无"
      const frontMatterForJob = extractFrontMatter(workText);
      for (const tf of extractList) {
        const k = Object.keys(fields).find((ok) => ok.trim().toLowerCase() === tf.name.trim().toLowerCase());
        if (k) fields[k] = normalizeSpecialFieldValue(tf.name, typeof fields[k] === 'string' ? fields[k] : String(fields[k] ?? ''));
        // v6.20.8：英文标题串味兜底——若 frontMatter 没识别出英文标题，但模型返回的值命中其他记录的标题片段，强制改为"无"
        if (k && isEnglishTitleField(tf.name) && !frontMatterForJob.titleEn) {
          const v = String(fields[k] ?? '').trim();
          if (v && v !== '无' && opts.foreignSnippets?.some((s) => s && v.toLowerCase().includes(s.toLowerCase()))) {
            fields[k] = '无';
          }
        }
      }
      // 精读重试：AI 返回无效值（未提及/拒答/占位符/引文串/编造话术）的字段，改用精读模式（单字段+全文+该字段自己的提示词）再试一次。
      // 标题/关键词/摘要/相关文献是高误报字段——批量模式下 AI 容易拿元数据凑数，故这四类字段即使返回了"看似有效"的值也要复核一次（信任精读结果）。
      // v6.27.0：eco（省费用）模式下跳过"有值也复核"——每多复核一个字段就多一次全文调用的钱；
      // eco 只对返回无效值的字段做最后一次精读补救（保底可用），有值的直接信任批量结果。
      const recheckEnabled = opts.extractMode !== 'eco';
      const needsRetry = (f: TargetField): boolean => {
        const fDesc = descToText(f.description).trim();
        const k = Object.keys(fields).find((ok) => ok.trim().toLowerCase() === f.name.trim().toLowerCase());
        const v = k ? fields[k] : undefined;
        const s = v == null ? '' : String(v).trim();
        if (!isFieldValueValid(f.name, v, fDesc, { baseInfo: tableBaseInfoForJob || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '' })) return true;
        if (!recheckEnabled) return false;
        if (isTitleField(f.name) && s === '无') return true;
        // 高误报字段：批量结果有值也要精读复核（精读带全文+专项规则，可信度更高）
        return isTitleField(f.name) || isKeywordField(f.name) || isAbstractField(f.name) || isRelatedWorkField(f.name);
      };
      // 排序：无效值字段（必须重试出结果）优先，有值的高风险复核字段排后，防止 slice 截断把无效字段挤掉
      const retryAll = extractList.filter((f) => needsRetry(f));
      const retryInvalid = retryAll.filter((f) => {
        const fDesc = descToText(f.description).trim();
        const k = Object.keys(fields).find((ok) => ok.trim().toLowerCase() === f.name.trim().toLowerCase());
        return !isFieldValueValid(f.name, k ? fields[k] : undefined, fDesc, { baseInfo: tableBaseInfoForJob || fields['基础信息'] || fields['文章信息'] || '', referencesText: referencesText || '' });
      });
      const retryRecheck = retryAll.filter((f) => !retryInvalid.includes(f));
      const retryFields = [...retryInvalid, ...retryRecheck].slice(0, 12);
      if (retryFields.length) {
        const invalidMsg = retryInvalid.length ? `${retryInvalid.length} 个无效` : '';
        const recheckMsg = retryRecheck.length ? `${retryRecheck.length} 个待复核` : '';
        setState({ status: 'generating', message: `精读重试中（${[invalidMsg, recheckMsg].filter(Boolean).join(' + ')}：${retryFields.map((f) => f.name).join('、')}），耗时与字段数成正比…` });
        trace(`[精读] 触发${recheckEnabled ? '复核' : '补救'}：${[invalidMsg, recheckMsg].filter(Boolean).join(' + ')} → ${retryFields.map((f) => f.name).join('、')}`);
        try {
          const r2 = await extractFieldsAuto(workText, retryFields, { provider: opts.provider, apiKey: opts.apiKey, model: opts.model }, ac.signal, 'single', undefined, opts.concurrency, cost);
          const retryReferencesText = r2.referencesText || referencesText || '';
          raws = [...raws, ...r2.raws];
          for (const [k, vRaw] of Object.entries(r2.fields)) {
            const rf = retryFields.find((f) => f.name.trim().toLowerCase() === k.trim().toLowerCase());
            if (!rf) continue;
            const s = normalizeSpecialFieldValue(rf.name, (typeof vRaw === 'string' ? vRaw : String(vRaw)).trim());
            const origKey = Object.keys(fields).find((ok) => ok.trim().toLowerCase() === k.trim().toLowerCase());
            const rfDesc = descToText(rf.description).trim();
            if (isFieldValueValid(rf.name, s, rfDesc, { baseInfo: tableBaseInfoForJob || fields['基础信息'] || fields['文章信息'] || '', referencesText: retryReferencesText || '' })) {
              // 精读结果有效 → 覆盖批量结果
              if (origKey) fields[origKey] = s; else fields[k] = s;
            } else if (retryInvalid.includes(rf)) {
              // 无效字段精读仍无效 → 清掉批量阶段的垃圾值（拒答/编造/占位符），宁缺勿滥
              if (origKey) delete fields[origKey]; else delete fields[k];
            }
            // 高风险复核字段精读也无效 → 保留批量原值（批量结果可能仍是对的）
          }
        } catch { /* 重试失败不影响主结果 */ }
      }
      // v6.20.9：兜底回填——模型对摘要/期刊/相关文献可能返回空或"未提及"，但 frontMatter 或 References 区块已结构化解析出内容，直接利用
      // v6.27.0：eco 模式同样执行兜底回填（零成本、纯本地），保证缺漏字段仍有结构化数据兜底
      for (const tf of extractList) {
        const k = Object.keys(fields).find((ok) => ok.trim().toLowerCase() === tf.name.trim().toLowerCase());
        let s = k ? String(fields[k] ?? '').trim() : '';
        s = stripFieldNamePrefix(tf.name, stripThinkTags(s));
        if (s && !isEmptyValue(s)) continue; // 已有有效值，不动
        if (isAbstractField(tf.name) && frontMatterForJob.abstract) {
          const fallbackAbs = stripFieldNamePrefix(tf.name, stripThinkTags(frontMatterForJob.abstract)).trim();
          if (fallbackAbs && !looksLikeFabrication(fallbackAbs) && !looksLikeBaseInfoDump(tf.name, fallbackAbs, tableBaseInfoForJob || fields['基础信息'] || fields['文章信息'] || '')) {
            fields[k || tf.name] = fallbackAbs;
            continue;
          }
        }
        if (isJournalField(tf.name) && frontMatterForJob.journal) {
          // v6.20.10：模型返回的期刊值可能洗后仍为空/垃圾（如 ", UOC"），要先清洗再判断是否跳过
          const cleanedJour = sanitizeJournalValue(tf.name, s);
          if (cleanedJour && !isEmptyValue(cleanedJour)) {
            fields[k || tf.name] = cleanedJour;
            continue;
          }
          const fallbackJour = stripFieldNamePrefix(tf.name, stripThinkTags(frontMatterForJob.journal)).trim();
          if (fallbackJour && !isEmptyValue(fallbackJour)) {
            fields[k || tf.name] = fallbackJour;
            continue;
          }
        }
        if (isRelatedWorkField(tf.name) && referencesText && referencesText.length >= 20) {
          // 判断模型返回的相关文献是否有效：非空+不是占位+清洗后条目≥2
          const cleanedRw = sanitizeMonographRelatedWork(s, referencesText);
          const rwItems = cleanedRw.split(/\r?\n/).filter((x) => x.trim().length >= 15);
          const hasValidRw = cleanedRw && !isEmptyValue(cleanedRw) && rwItems.length >= 2;
          if (!hasValidRw) {
            // 优先取编号条目；没有编号则按行取前 3 条，并限制总长度避免表格截断
            const lines = referencesText.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
            const items = lines.filter((x) => x.length >= 15);
            if (items.length >= 1) {
              let pick = '';
              for (let i = 0; i < Math.min(3, items.length); i++) {
                const next = pick ? pick + '\n' + items[i] : items[i];
                if (next.length > 1000) break;
                pick = next;
              }
              if (pick) fields[k || tf.name] = pick;
            }
          }
          continue;
        }
        // v6.20.10：中文专著缺少 Abstract/Keywords 栏时，摘要/关键词字段直接填"未提及"，避免反复空跑
        if (frontMatterForJob.titleCn && !frontMatterForJob.titleEn && frontMatterForJob.year) {
          if (isAbstractField(tf.name) && !frontMatterForJob.abstract) {
            fields[k || tf.name] = '未提及';
            continue;
          }
          if (isKeywordField(tf.name) && !frontMatterForJob.keywords) {
            fields[k || tf.name] = '未提及';
            continue;
          }
        }
        // v6.20.9：基础信息/文章信息字段兜底——若模型输出为空、未提及、章节简介，或缺少 frontMatter 已识别的标题/作者/年份，直接用 frontMatter 强制拼接一段结构化书目信息
        if (isBaseInfoField(tf.name)) {
          const hasKeyMeta = frontMatterForJob.titleCn || frontMatterForJob.titleEn || frontMatterForJob.authors || frontMatterForJob.journal || frontMatterForJob.year;
          const looksLikeOutline = /第[一二三四五六七八九十\d]+章|chapter\s+\d+|目录|contents\b|前言|绪论|结语/i.test(s) && !/[《"'“”]/.test(s);
          const hasTitle = (frontMatterForJob.titleCn && s.includes(frontMatterForJob.titleCn)) || (frontMatterForJob.titleEn && s.toLowerCase().includes(frontMatterForJob.titleEn.toLowerCase()));
          const hasAuthor = frontMatterForJob.authors && s.replace(/[,，;；、]/g, '').includes(frontMatterForJob.authors.replace(/[,，;；、]/g, '').slice(0, 8));
          const hasYear = frontMatterForJob.year && s.includes(frontMatterForJob.year);
          if (hasKeyMeta && (!s || isEmptyValue(s) || looksLikeOutline || !hasTitle || !hasAuthor || !hasYear)) {
            const parts: string[] = [];
            if (frontMatterForJob.titleCn) parts.push(`《${frontMatterForJob.titleCn}》`);
            if (frontMatterForJob.titleEn) parts.push(frontMatterForJob.titleEn);
            if (frontMatterForJob.authors) parts.push(`${frontMatterForJob.authors} 著`);
            if (frontMatterForJob.journal) parts.push(`发表于 ${frontMatterForJob.journal}`);
            if (frontMatterForJob.year) parts.push(`${frontMatterForJob.year} 年`);
            if (frontMatterForJob.doi) parts.push(`DOI: ${frontMatterForJob.doi}`);
            if (frontMatterForJob.abstract) parts.push(`摘要：${frontMatterForJob.abstract.slice(0, 800)}`);
            if (frontMatterForJob.keywords) parts.push(`关键词：${frontMatterForJob.keywords}`);
            const fallbackBase = parts.filter(Boolean).join('，');
            if (fallbackBase) fields[k || tf.name] = fallbackBase;
          }
        }
      }
      // v6.20.9：标题类字段最终清洗——防止 single 精读重试结果又把串味/错误值覆盖回来
      for (const tf of extractList) {
        const k = Object.keys(fields).find((ok) => ok.trim().toLowerCase() === tf.name.trim().toLowerCase());
        if (!k) continue;
        let v = String(fields[k] ?? '').trim();
        v = stripFieldNamePrefix(tf.name, stripThinkTags(v));
        v = normalizeSpecialFieldValue(tf.name, v);
        // 英文标题：中文文献（frontMatter 识别出中文标题且无英文标题）只能为"无"
        if (isEnglishTitleField(tf.name) && !frontMatterForJob.titleEn && frontMatterForJob.titleCn) {
          v = '无';
        }
        // 英文标题：frontMatter 未识别出英文标题，但值命中其他记录标题片段 → 串味，改为"无"
        else if (isEnglishTitleField(tf.name) && !frontMatterForJob.titleEn && v && v !== '无' && opts.foreignSnippets?.some((s) => s && v.toLowerCase().includes(s.toLowerCase()))) {
          v = '无';
        }
        // 标题类字段：命中其他记录标题片段视为串味清空
        else if (isTitleField(tf.name) && v && v !== '无' && !isBaseInfoField(tf.name) && isLikelyForeignTitle(v, opts.foreignSnippets || [])) {
          v = '';
        }
        fields[k] = v;
      }
      // 与旧缓存合并（新结果优先），缓存始终保存"目前已知最全"的字段集
      // v6.20.1：旧缓存可能含错误值（如英文中文题目/元数据摘要），只合并其中仍有效的部分
      const mergedFields: Record<string, string> = { ...fields };
      if (partialCached) {
        const baseInfo = tableBaseInfoForJob || fields['基础信息'] || fields['文章信息'] || partialCached['基础信息'] || partialCached['文章信息'] || '';
        const refText = referencesText || partialCached['相关文献'] || partialCached['参考文献'] || '';
        for (const [k, raw] of Object.entries(partialCached)) {
          if (k in mergedFields || !raw) continue;
          const s = normalizeSpecialFieldValue(k, String(raw)).trim();
          if (s && isFieldValueValid(k, s, undefined, { baseInfo, referencesText: refText })) mergedFields[k] = s;
        }
      }
      const elapsed = Math.round((Date.now() - startedAt) / 1000);
      const elapsedStr = elapsed >= 60 ? `${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒` : `${elapsed} 秒`;
      // v6.26.5：本篇费用汇总（tokens 按单价表折算，Files 解析按页计）
      const costTotal = cost.total({ provider: opts.provider, apiKey: opts.apiKey, model: opts.model });
      const costStr = formatCost(costTotal);
      trace(`[费用] ${job.name}：${costStr}`);
      setAiReturnPreview(
        (raws.length ? `===== AI 原始返回 =====\n${raws.join('\n\n')}\n\n` : '') +
        '===== 解析后的字段值 =====\n' +
        Object.entries(fields).map(([k, v]) => `${k} = ${(typeof v === 'string' ? v : String(v)).slice(0, 30)}${(typeof v === 'string' ? v : String(v)).length > 30 ? '…' : ''}`).join('\n')
      );
      // 写入信任度必须在 setCache 之前计算：本次刚提取的标题已经过防呆重试确认 → 信任本次提取前的旧缓存状态
      const preWriteEntry = getCache(key);
      const titlesTrustedForWrite = !!preWriteEntry && preWriteEntry.guardVer >= TITLE_GUARD_VER;
      setCache(key, mergedFields);
      if (opts.write) {
        const w = await writeFields(table, job, mergedFields, opts.effectiveFields, opts.onlyEmpty, titlesTrustedForWrite, referencesText || '', opts.foreignSnippets);
        const parts = [`${partialCached ? '缓存补提后写入' : '写入'} ${w.successCount}/${opts.effectiveFields.length}`];
        if (w.emptyCount) parts.push(`AI未给 ${w.emptyCount}`);
        if (w.echoCount) parts.push(`过滤回声 ${w.echoCount}`);
        if (w.existingCount) parts.push(`已有跳过 ${w.existingCount}`);
        if (w.failCount) parts.push(`失败 ${w.failCount}：${w.failedFields.join('、')}`);
        if (w.clearedCount) parts.push(`清理旧垃圾 ${w.clearedCount}`);
        trace(`[写表] ${job.name}：${parts.join('，')}`);
        setState({ status: 'done', message: `[${APP_VER}] ${parts.join('，')}，耗时 ${elapsedStr}，本篇花费：${costStr}`, successCount: w.successCount, failCount: w.failCount });
      } else {
        setState({ status: 'done', message: `已缓存 · 共 ${Object.keys(mergedFields).length} 字段（本次新提 ${Object.keys(fields).length}），耗时 ${elapsedStr}，本篇花费：${costStr}`, successCount: Object.keys(mergedFields).length });
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') { setState({ status: 'error', message: '已停止' }); return; }
      const errMsg = String(e?.message || e);
      trace(`✗ ${job.name}：流程异常：${errMsg.slice(0, 200)}`);
      // v6.14：网络层瞬时错误（Failed to fetch 等，附件下载和 AI 调用都可能撞上）自动重试 1 次，
      // 避免整条记录因一次网络波动全军覆没（实测案例：记录整行 0 字段 + "Failed to fetch"）
      if (!opts._retried && /failed to fetch|networkerror|load failed|timed?\s*out|network/i.test(errMsg)) {
        setState({ status: 'pending', message: '网络波动，5 秒后自动重试本条记录…' });
        trace(`↻ ${job.name}：网络波动，5 秒后自动重试`);
        setTimeout(() => { processJob(job, table, ac, { ...opts, _retried: true }); }, 5000);
        return;
      }
      setState({ status: 'error', message: `[${APP_VER}] ${errMsg.slice(0, 480)}`, failCount: opts.effectiveFields.length, failedFields: opts.effectiveFields.map((f) => f.name) });
    }
  }, [attachFieldId, concurrency]);

  const run = useCallback(async () => {
    if (!tableId || !attachFieldId) { Toast.warning({ content: '请先选择数据表和附件字段' }); return; }
    if (!apiKey) { Toast.warning({ content: `请填写 ${PROVIDERS[provider].label} API Key` }); return; }
    if (provider === 'custom') {
      if (!customBaseUrl.trim()) { Toast.warning({ content: '请填写自定义接口 Base URL' }); return; }
      if (!customModel.trim()) { Toast.warning({ content: '请填写自定义模型名' }); return; }
      PROVIDERS.custom.baseUrl = customBaseUrl.trim();
    }
    const effectiveFields = (selectedFieldIds && selectedFieldIds.size) ? targetFields.filter((f) => selectedFieldIds.has(f.fieldId)) : targetFields;
    if (!effectiveFields.length) { Toast.warning({ content: '当前表没有可提取的文本字段（请先建好带提示词的文本字段）' }); return; }
    // 强制重新提取 = 忽略缓存 + 覆盖已有内容（否则“仅填充空字段”会拦住写入，让人误以为没重新提取）
    const effOnlyEmpty = onlyEmpty && !forceRefresh;
    saveCfg(provider, apiKey, provider === 'custom' ? customModel : model, onlyEmpty);
    setRunning(true);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const table = await bitable.base.getTableById(tableId);
      const recordIds = await table.getRecordIdList();
      // v6.18：预扫前收集跨记录标题片段，用于识别串味垃圾
      const foreignSnippets: string[] = [];
      for (const rid of recordIds) {
        const rec = await table.getRecordById(rid);
        const baseInfo = String(((rec.fields as any)['基础信息'] || (rec.fields as any)['文章信息']) ?? '').trim();
        if (baseInfo) foreignSnippets.push(baseInfo.slice(0, 60));
        for (const tf of effectiveFields) {
          if (!isTitleField(tf.name)) continue;
          const v = (rec.fields as any)[tf.fieldId];
          const s = (Array.isArray(v) ? v.map((x: any) => x?.text ?? x ?? '').join('') : String(v ?? '')).trim();
          if (s && s !== '无') foreignSnippets.push(s);
        }
      }
      // 预扫：
      // - 勾选“仅补提空字段”→ 逐记录找出空/无效字段，只提取这些（不再整行跳过）
      // - 未勾选（全量重提）→ 旧的整行跳过逻辑（skipThreshold）
      const prescan = await Promise.all(recordIds.map(async (rid) => {
        const rec = await table.getRecordById(rid);
        const atts = (rec.fields as any)[attachFieldId] as any[] | undefined;
        if (!atts?.[0]?.token) return { filled: 0, extracted: false, emptyFields: [] as TargetField[] };
        // 标题防呆：该记录缓存缺失/旧版（guardVer 低）时，表格里标题的"无"/引文串未经过防呆确认 → 不算有效，需要复核
        const entry = getCache(cacheKey(rid, atts[0].token));
        const titlesTrusted = !!entry && entry.guardVer >= TITLE_GUARD_VER;
        const valid = (tf: TargetField, curStr: string): boolean => {
          // v6.16.2：预扫也传入 baseInfo（取当前记录的"基础信息"/"文章信息"），确保"摘要"与基础信息重复的题录污染被识别为空字段
          const curBaseInfo = String(((rec.fields as any)['基础信息'] || (rec.fields as any)['文章信息']) ?? '');
          if (!isFieldValueValid(tf.name, curStr, tf.description, { baseInfo: curBaseInfo, referencesText: '' })) return false;
          if (!titlesTrusted && titleNeedsRecheck(tf.name, curStr)) return false;
          return true;
        };
        const cellStr = (v: any): string => (Array.isArray(v) ? v.map((s: any) => s?.text ?? s ?? '').join('') : String(v ?? '')).trim();
        if (effOnlyEmpty) {
          // 注意："无"（英文标题类字段）经防呆确认后是合法终值，不算空字段，避免纯中文文献被反复重提
          const emptyFields = effectiveFields.filter((tf) => !valid(tf, cellStr((rec.fields as any)[tf.fieldId])));
          return { filled: effectiveFields.length - emptyFields.length, extracted: emptyFields.length === 0, emptyFields };
        }
        if (skipThreshold === 0) return { filled: 0, extracted: false, emptyFields: [] as TargetField[] };
        let filled = 0;
        for (const tf of effectiveFields) {
          if (valid(tf, cellStr((rec.fields as any)[tf.fieldId]))) filled += 1;
        }
        return { filled, extracted: filled >= skipThreshold, emptyFields: [] as TargetField[] };
      }));
      const jobs: RecState[] = [];
      for (let i = 0; i < recordIds.length; i++) {
        const rec = await table.getRecordById(recordIds[i]);
        const first = (rec.fields as any)[attachFieldId]?.[0];
        if (!first?.token) continue;
        if (prescan[i].extracted) {
          jobs.push({ recordId: recordIds[i], name: first.name || '未命名附件', status: 'skipped', message: effOnlyEmpty ? `全部 ${effectiveFields.length} 个字段已有有效内容，跳过` : `已提取过（${prescan[i].filled}/${effectiveFields.length} 个字段已有内容），跳过`, skipped: true });
        } else {
          jobs.push({ recordId: recordIds[i], name: first.name || '未命名附件', token: first.token, status: 'pending', message: '', onlyFields: effOnlyEmpty ? prescan[i].emptyFields : undefined });
        }
      }
      setRecs(jobs);
      if (!jobs.length) { Toast.warning({ content: '未找到带附件的记录' }); setRunning(false); return; }
      // v6.28.0：记录级并行——多记录同时处理（默认 2，上限 4）。
      // 单条记录内部的 AI 字段提取已有并发设置；这里是把"下载→解析→OCR→AI→写回"整条流水线并行开多条，
      // 记录间互不依赖、缓存按记录隔离，AI 调用次数不变、费用不变，只是总耗时大幅下降。
      // v6.28.1：记录级并行度直接=用户选的"同时提取篇数"（不再间接推导）
      const RECORD_CONC = Math.max(1, Math.min(8, concurrency));
      trace(`[批量] 共 ${jobs.length} 条待处理记录，同时提取 ${RECORD_CONC} 篇`);
      let rNext = 0;
      const recordWorker = async () => {
        while (rNext < jobs.length) {
          if (ac.signal.aborted) return;
          const job = jobs[rNext++];
          if (job.skipped) continue;
          await processJob(job, table, ac, { write: true, useCache: true, forceRefresh, effectiveFields, extractMode, parseLimit, onlyEmpty: effOnlyEmpty, onlyFields: job.onlyFields, provider, apiKey, model: provider === 'custom' ? customModel : model, concurrency, foreignSnippets });
        }
      };
      await Promise.all(Array.from({ length: Math.min(RECORD_CONC, jobs.length) }, recordWorker));
    } catch (e: any) {
      Toast.error({ content: `执行出错：${String(e?.message || e)}` });
    } finally {
      setRunning(false);
    }
  }, [tableId, attachFieldId, apiKey, model, customBaseUrl, customModel, concurrency, onlyEmpty, targetFields, selectedFieldIds, extractMode, parseLimit, skipThreshold, forceRefresh, processJob]);

  const runPreExtract = useCallback(async () => {
    if (!tableId || !attachFieldId) { Toast.warning({ content: '请先选择数据表和附件字段' }); return; }
    if (!apiKey) { Toast.warning({ content: `请填写 ${PROVIDERS[provider].label} API Key` }); return; }
    if (provider === 'custom') {
      if (!customBaseUrl.trim()) { Toast.warning({ content: '请填写自定义接口 Base URL' }); return; }
      if (!customModel.trim()) { Toast.warning({ content: '请填写自定义模型名' }); return; }
      PROVIDERS.custom.baseUrl = customBaseUrl.trim();
    }
    const effectiveFields = (selectedFieldIds && selectedFieldIds.size) ? targetFields.filter((f) => selectedFieldIds.has(f.fieldId)) : targetFields;
    if (!effectiveFields.length) { Toast.warning({ content: '当前表没有可提取的文本字段' }); return; }
    saveCfg(provider, apiKey, provider === 'custom' ? customModel : model, onlyEmpty);
    setPrerunning(true);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const table = await bitable.base.getTableById(tableId);
      const recordIds = await table.getRecordIdList();
      const jobs: RecState[] = [];
      for (const rid of recordIds) {
        const rec = await table.getRecordById(rid);
        const first = (rec.fields as any)[attachFieldId]?.[0];
        if (first?.token) jobs.push({ recordId: rid, name: first.name || '未命名附件', token: first.token, status: 'pending', message: '' });
      }
      setRecs(jobs);
      if (!jobs.length) { Toast.warning({ content: '未找到带附件的记录' }); setPrerunning(false); return; }
      // v6.28.0：预提取同样支持记录级并行（跟随并发设置推导，与正式提取一致）
      // v6.28.1：预提取同样直接使用用户选的"同时提取篇数"
      const RECORD_CONC = Math.max(1, Math.min(8, concurrency));
      trace(`[预提取] 共 ${jobs.length} 条记录，同时提取 ${RECORD_CONC} 篇`);
      let rNext = 0;
      const recordWorker = async () => {
        while (rNext < jobs.length) {
          if (ac.signal.aborted) return;
          const job = jobs[rNext++];
          await processJob(job, table, ac, { write: false, useCache: true, forceRefresh: false, effectiveFields, extractMode, parseLimit, onlyEmpty, provider, apiKey, model: provider === 'custom' ? customModel : model, concurrency });
        }
      };
      await Promise.all(Array.from({ length: Math.min(RECORD_CONC, jobs.length) }, recordWorker));
      Toast.success({ content: `后台预提取完成，已缓存 ${jobs.length} 篇；点“开始批量提取”即可秒出` });
    } catch (e: any) {
      Toast.error({ content: `执行出错：${String(e?.message || e)}` });
    } finally {
      setPrerunning(false);
    }
  }, [tableId, attachFieldId, apiKey, model, customBaseUrl, customModel, concurrency, onlyEmpty, targetFields, selectedFieldIds, extractMode, parseLimit, processJob]);


  const doneCount = recs.filter((r) => r.status === 'done').length;
  const skipCount = recs.filter((r) => r.status === 'skipped').length;
  const statusText: Record<RecState['status'], string> = {
    pending: '等待', downloading: '下载附件', parsing: '解析 PDF',
    generating: 'AI 生成中', done: '✅ 完成', skipped: '⏭️ 已提取，跳过', error: '❌ 失败',
  };

  return (
    <main style={{ padding: 12, fontSize: 13 }}>
      <h4 style={{ margin: '0 0 8px' }}>📄 智能文档提取器 <span style={{ fontSize: 12, color: '#999', fontWeight: 400 }}>{APP_VER}</span><span style={{ fontSize: 11, color: '#aaa', fontWeight: 400 }}>（支持论文/合同/报告/图片等任意文档）</span></h4>
      {ocrPrompt && (
        <Banner
          type="warning"
          closeIcon={null}
          style={{ margin: '6px 0' }}
          description={
            <div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>📖 检测到纯扫描件 PDF（无文本层）</div>
              <div style={{ marginBottom: 8 }}>「{ocrPrompt.recordName}」没有可提取的文字层。是否改用视觉模型 <b>{ocrPrompt.visionModel}</b> 逐页"看图转录"？（速度较慢，每页一次调用）</div>
              <Button size="small" type="primary" theme="solid" onClick={() => ocrPendingRef.current?.resolve(true)}>开始 OCR 转录</Button>{' '}
              <Button size="small" onClick={() => ocrPendingRef.current?.resolve(false)}>跳过该记录</Button>
            </div>
          }
        />
      )}
        <Banner
        type="info"
        closeIcon={null}
        description="自动读取本表所有“文本”字段作为提取目标，字段名+字段描述即为提示词；按行提取并写回对应字段。解析在本地完成（免费）。结果按记录缓存到浏览器本地：下次同篇直接秒出；也可先“后台预提取”缓存，再秒写。"
      />
      {parsedChars !== null && (
        <div style={{ fontSize: 12, color: '#666', marginTop: 6 }}>
          上次解析总字符数：{parsedChars.toLocaleString()}
          {textQuality && (
            <span style={{ marginLeft: 8, color: textQuality.ok ? '#2ea44f' : '#d33' }}>
              （可读率 {((textQuality.cjkRatio + textQuality.latinRatio) * 100).toFixed(1)}%{textQuality.ok ? '，正常' : '，异常！'}）
            </span>
          )}
        </div>
      )}
      {textQuality && !textQuality.ok && (
        <Banner
          type="danger"
          closeIcon={null}
          style={{ marginTop: 6 }}
          description={textQuality.reason}
        />
      )}
      {textQuality && (
        <Collapsible style={{ marginTop: 6 }}>
          <div style={{ fontSize: 12, color: '#666', background: '#f6f6f6', padding: 8, borderRadius: 6, wordBreak: 'break-all', maxHeight: 160, overflow: 'auto' }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>解析文本开头 300 字样本（检查是否乱码）：</div>
            {textQuality.sample || '（空）'}
          </div>
        </Collapsible>
      )}
      {aiReturnPreview && (
        <Collapsible title="AI 返回值详情（调试）" style={{ marginTop: 6 }}>
          <div style={{ fontSize: 12, color: '#555', background: '#f6f6f6', padding: 8, borderRadius: 6, wordBreak: 'break-all', maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
            {aiReturnPreview}
          </div>
        </Collapsible>
      )}
      {runLog.length > 0 && (
        <Collapsible title={`运行日志（${runLog.length} 条·调试阶段全链路可见）`} defaultOpen style={{ marginTop: 6 }}>
          <div
            ref={logRef}
            style={{ fontSize: 12, color: '#444', background: '#f4f6f8', padding: 8, borderRadius: 6, maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap', fontFamily: 'Menlo, Consolas, monospace', lineHeight: 1.6 }}
          >
            {runLog.map((l, i) => (
              <div key={i} style={{ color: l.includes('✗') || l.includes('失败') || l.includes('超时') || l.includes('⚠') ? '#c0392b' : l.includes('✓') || l.includes('完成') ? '#1e7e34' : '#444' }}>{l}</div>
            ))}
          </div>
        </Collapsible>
      )}
      <Form labelPosition="top" style={{ marginTop: 10 }}>
        <Form.Slot label="数据表">
          <Select
            value={tableId}
            onChange={(v) => onTableChange(v as string)}
            style={{ width: '100%' }}
            optionList={tableMetaList.map((t) => ({ label: t.name, value: t.id }))}
          />
        </Form.Slot>
        <Form.Slot label="附件字段（取每个记录的第 1 个附件）">
          <Select
            value={attachFieldId}
            onChange={(v) => setAttachFieldId(v as string)}
            style={{ width: '100%' }}
            placeholder={attachFields.length ? undefined : '当前表没有附件字段'}
            optionList={attachFields}
          />
        </Form.Slot>
        <Form.Slot label="AI 平台">
          <Select
            value={provider}
            onChange={(v) => {
              const p = v as ProviderId;
              setProvider(p);
              // v6.31.0：切换平台时自动带出该平台保存过的 Key 和模型——
              // 无保存记录才落回默认模型并要求重新填写 Key
              const savedForP = providerKeys[p];
              if (p === 'custom') {
                setModel(customModel || '');
                if (savedForP?.apiKey && !apiKey.startsWith('sk-')) setApiKey(savedForP.apiKey);
              } else {
                const nextModel = savedForP?.model && PROVIDERS[p].models.includes(savedForP.model)
                  ? savedForP.model
                  : PROVIDERS[p].models[0];
                setModel(nextModel);
                setApiKey(savedForP?.apiKey || '');
              }
              setTestResults(null);
            }}
            style={{ width: '100%' }}
            optionList={Object.entries(PROVIDERS).map(([k, p]) => ({ label: p.label, value: k }))}
          />
        </Form.Slot>
        <Form.Slot label={`${PROVIDERS[provider].label} API Key${providerKeys[provider]?.apiKey ? '（已保存该平台密钥，切换自动带回）' : ''}`}>
          <Input
            mode="password"
            value={apiKey}
            onChange={(v) => {
              setApiKey(v);
              // v6.31.0：Key 输入即实时归入当前平台的独立存储（含模型），防止切换丢失未点保存的输入
              setProviderKeys((prev) => ({ ...prev, [provider]: { apiKey: v, model: provider === 'custom' ? (customModel || model) : model } }));
            }}
            placeholder={PROVIDERS[provider].apiKeyPlaceholder}
          />
          <div style={{ marginTop: 6 }}>
            <Button
              size="small"
              loading={testing}
              onClick={async () => {
                if (!apiKey.trim()) { Toast.warning({ content: '请先填写 API Key' }); return; }
                setTesting(true);
                setTestResults(null);
                trace(`[测试] 开始自检：平台 ${PROVIDERS[provider].label}，模型 ${provider === 'custom' ? customModel : model}`);
                try {
                  const effectiveModel = model || PROVIDERS[provider].models[0];
                  const r = await testConnection({ provider, apiKey: apiKey.trim(), model: provider === 'custom' ? (customModel || model) : effectiveModel });
                  setTestResults(r);
                  trace(`[测试] ${r.ok ? '✓ 全部通过' : '✗ 存在失败项'}：${r.steps.map((s) => `${s.name}=${s.ok ? '✓' : '✗'}`).join('，')}`);
                  if (r.ok) Toast.success({ content: '连接测试全部通过，可以开始提取' });
                  else Toast.error({ content: `「${r.steps.find((s) => !s.ok)?.name}」未通过，详情见下方` });
                } catch (e: any) {
                  Toast.error({ content: `测试出错：${String(e?.message || e).slice(0, 120)}` });
                } finally { setTesting(false); }
              }}
            >
              🔌 测试连接
            </Button>
          </div>
          {testResults && (
            <div style={{ marginTop: 8, fontSize: 12, border: '1px solid #e0e0e0', borderRadius: 6, overflow: 'hidden' }}>
              {testResults.steps.map((s, i) => (
                <div key={i} style={{ padding: '5px 8px', borderBottom: '1px solid #f0f0f0', background: s.ok ? '#f0fff4' : '#fff5f5' }}>
                  <span style={{ color: s.ok ? '#1e7e34' : '#c0392b', fontWeight: 600 }}>{s.ok ? '✓' : '✗'}</span>{' '}
                  <b>{s.name}</b>
                  {s.ms > 0 && <span style={{ color: '#999' }}> · {(s.ms / 1000).toFixed(1)}s</span>}
                  <div style={{ color: '#555', marginTop: 2, wordBreak: 'break-all' }}>{s.detail}</div>
                </div>
              ))}
            </div>
          )}
        </Form.Slot>
        {provider === 'custom' && (
          <Form.Slot label="自定义接口 Base URL">
            <Input
              value={customBaseUrl}
              onChange={(v) => setCustomBaseUrl(v)}
              placeholder="https://api.example.com/v1（需以 /v1 结尾，OpenAI 兼容）"
            />
          </Form.Slot>
        )}
        <Form.Slot label="模型">
          {provider === 'custom' ? (
            <Input
              value={customModel}
              onChange={(v) => {
                setCustomModel(v);
                setModel(v); // 保持 model 与 customModel 同步，便于传给 AI 层
              }}
              placeholder="gpt-4o、claude-3-5-sonnet 等模型名"
            />
          ) : (
            <Select
              value={model}
              onChange={(v) => setModel(v as string)}
              style={{ width: '100%' }}
              optionList={PROVIDERS[provider].models.map((m) => ({ label: modelLabel(m), value: m }))}
            />
          )}
        </Form.Slot>
        {provider === 'kimi' && (
          <Banner type="info" closeIcon={null} description="Kimi 官方 chat 接口已可浏览器直连。k3.1-pro 解码较慢（约 3 分钟/批），扫描件 OCR 也会久——纯速度优先建议切「硅基流动 + DeepSeek-V4-Flash」或「DeepSeek 官方」（扫描件走 Files API 服务端直读，无需逐页 OCR）。" />
        )}
        {provider === 'deepseek' && (
          <Banner type="info" closeIcon={null} description="DeepSeek 官方：文字版文档本地解析后交 deepseek-flash 提取；扫描件自动上传官方 Files API 服务端直读（无需逐页转录），失败才回退逐页视觉转录。调试：下方「运行日志」实时显示每一步耗时与错误。" />
        )}
        <Banner type="info" closeIcon={null} description="通用提取：插件自动识别文档类型——论文文献启用学术规则包（题录结构化解析、References 校验等）；合同/报告/说明书等其他文档使用中性提取提示词。提取精度由字段描述的质量决定，描述写得越具体，结果越准。" />
        <Form.Slot label="提取模式">
          <Select
            value={extractMode}
            onChange={(v) => setExtractMode(v as ExtractMode)}
            style={{ width: '100%' }}
            optionList={[
              { label: '分批模式（每批 5 个字段·均衡·当前推荐）', value: 'chunk' },
              { label: '精读模式（逐字段精读·并发8·最准·最慢）', value: 'single' },
              { label: '快速模式（全部字段一次提取·最快≈30秒·字段多易错）', value: 'all' },
              { label: '省费用模式（全部字段仅 1 次调用·最省token·适合大批量）', value: 'eco' },
            ]}
          />
        </Form.Slot>
        {extractMode === 'eco' && (
          <Banner type="warning" closeIcon={null} description="省费用模式：全部字段只调用 1 次 AI，并跳过「有值也复核」（每多复核一个字段就多一次全文调用的费用），仅对提取失败的字段做一次精读补救。适合大批量跑数据；若某些字段质量不稳定，可切回分批/精读模式补提。" />
        )}
        <Form.Slot label="解析字数上限（越小越快越省额度）">
          <Select
            value={parseLimit}
            onChange={(v) => setParseLimit(v as number)}
            style={{ width: '100%' }}
            optionList={[
              { label: '前 8 万字符（推荐，多数字段够用，快）', value: 80000 },
              { label: '完整 15 万字符（最全，较慢）', value: 150000 },
              { label: '前 4 万字符（极速，适合只要标题/作者/摘要类）', value: 40000 },
              { label: '智能分段·不限字数（长文献/书籍，自动切段补漏）', value: 0 },
            ]}
          />
        </Form.Slot>
        <Form.Slot label="同时提取篇数（多记录并行·兼费用与效率）">
          <Select
            value={concurrency}
            onChange={(v) => setConcurrency(v as number)}
            style={{ width: '100%' }}
            optionList={[
              { label: '1 篇（最稳·最省心·费用最低不易触发限流）', value: 1 },
              { label: '2 篇（稳+快平衡）', value: 2 },
              { label: '3 篇（默认·推荐·速度与限流风险的平衡点）', value: 3 },
              { label: '4 篇（较快·平台限流宽松时用）', value: 4 },
              { label: '6 篇（快·易触发 TPM 限流）', value: 6 },
              { label: '8 篇（最快·需平台并发余量充足）', value: 8 },
            ]}
          />
        </Form.Slot>
        <Form.Slot label="提取模式（批量表格设置）">
          <Select
            value={extractMode}
            onChange={(v) => setExtractMode(v as ExtractMode)}
            style={{ width: '100%' }}
            optionList={[
              { label: '分批模式（每批 5 个字段·均衡·当前推荐）', value: 'chunk' },
              { label: '精读模式（逐字段精读·最准·最慢）', value: 'single' },
              { label: '快速模式（全部字段一次提取·最快≈30秒·字段多易错）', value: 'all' },
              { label: '省费用模式（全部字段仅 1 次调用·最省token·适合大批量）', value: 'eco' },
            ]}
          />
        </Form.Slot>
        <Checkbox checked={onlyEmpty} onChange={(e) => setOnlyEmpty((e.target as any).checked)}>
          仅补提空字段（只提取表里空/无效/之前失败的字段，已生成的不重提不覆盖；“无”“很抱歉…”等无效值会自动重提覆盖）
        </Checkbox>
        <Checkbox checked={forceRefresh} onChange={(e) => setForceRefresh((e.target as any).checked)}>
          强制重新提取（重新调 AI 全部再提一遍：忽略本地缓存 + 覆盖已有内容）
        </Checkbox>
        <Form.Slot label="已提取判定（批量时整行跳过的条件）">
          <Select
            value={skipThreshold}
            onChange={(v) => setSkipThreshold(v as number)}
            style={{ width: '100%' }}
            optionList={[
              { label: '有 1 个字段有内容即跳过（推荐，提取过就算）', value: 1 },
              { label: '有 3 个字段有内容才跳过', value: 3 },
              { label: '有 5 个字段有内容才跳过', value: 5 },
              { label: '全部字段都有内容才跳过（最严格）', value: 999 },
              { label: '从不跳过（全部重新提取）', value: 0 },
            ]}
          />
        </Form.Slot>
      </Form>

      {targetFields.length > 0 && (
        <Collapsible
          title={
            <span>
              提取字段：{selectedFieldIds && selectedFieldIds.size ? `已选 ${selectedFieldIds.size}/${targetFields.length} 个` : `全部 ${targetFields.length} 个`}
              （{extractMode === 'all' ? '快速模式' : extractMode === 'eco' ? '省费用模式' : extractMode === 'chunk' ? '分批模式' : '精读模式'}）
            </span>
          }
          style={{ margin: '6px 0' }}
        >
          <div style={{ margin: '4px 0 8px', display: 'flex', gap: 12 }}>
            <a style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => setSelectedFieldIds(new Set(targetFields.map((f) => f.fieldId)))}>全选</a>
            <a style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => setSelectedFieldIds(null)}>全不选（=全部提取）</a>
          </div>
          <ul style={{ margin: 4, paddingLeft: 18, maxHeight: 180, overflowY: 'auto', color: '#555' }}>
            {targetFields.map((f) => {
              const checked = !selectedFieldIds || selectedFieldIds.has(f.fieldId);
              return (
                <li key={f.fieldId}>
                  <Checkbox
                    checked={checked}
                    onChange={(e) => {
                      const on = (e.target as any).checked;
                      setSelectedFieldIds((prev) => {
                        const base = prev ?? new Set(targetFields.map((x) => x.fieldId));
                        const next = new Set(base);
                        if (on) next.add(f.fieldId); else next.delete(f.fieldId);
                        // 全部勾上等价于未筛选
                        if (next.size === targetFields.length) return null;
                        return next;
                      });
                    }}
                  >
                    <b>{f.name}</b>
                    {f.description ? ` — ${f.description}` : '（无描述，按字段名提取）'}
                  </Checkbox>
                </li>
              );
            })}
          </ul>
        </Collapsible>
      )}

      <div style={{ display: 'flex', gap: 8, margin: '10px 0', flexWrap: 'wrap' }}>
        <Button theme="solid" type="primary" loading={running} onClick={run}>
          {running
            ? `处理中 ${doneCount}/${recs.length}（跳过 ${skipCount}）`
            : '开始批量提取'}
        </Button>
        {running && <Button onClick={() => abortRef.current?.abort()}>停止</Button>}
        <Button loading={prerunning} onClick={runPreExtract}>
          {prerunning ? `后台预提取中…` : '后台预提取(缓存)'}
        </Button>
      </div>
      {prerunning && (
        <div style={{ fontSize: 12, color: '#666', marginTop: -4 }}>
          后台预提取：逐篇提取并缓存到本地（不写字段）。完成后点“开始批量提取”即可秒出，面板关闭也不丢失。
        </div>
      )}

      {recs.length > 0 && (
        <div style={{ maxHeight: 300, overflowY: 'auto', borderTop: '1px solid #eee' }}>
          {recs.map((r) => (
            <div key={r.recordId} style={{ padding: '6px 0', borderBottom: '1px solid #f2f2f2' }}>
              <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                {(r.status === 'downloading' || r.status === 'parsing' || r.status === 'generating') && <Spin size="small" />}
                {' '}{r.name}
              </div>
              <div style={{ color: r.status === 'error' ? '#d45' : '#888' }}>
                {statusText[r.status]}{r.message ? ` · ${r.message}` : ''}
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
