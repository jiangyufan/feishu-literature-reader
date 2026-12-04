// v6.25.0：轻量运行日志（调试阶段全链路可见性）
// 任何模块都可 trace() 一条带时间戳的日志；App.tsx 注册 hook 后实时落到 UI 的「运行日志」面板。
type TraceFn = (line: string) => void;

let hook: TraceFn | null = null;

export function setTraceHook(fn: TraceFn | null): void {
  hook = fn;
}

export function trace(msg: string): void {
  const t = new Date();
  const ts =
    String(t.getHours()).padStart(2, '0') + ':' +
    String(t.getMinutes()).padStart(2, '0') + ':' +
    String(t.getSeconds()).padStart(2, '0');
  const line = `[${ts}] ${msg}`;
  try { hook?.(line); } catch { /* 日志挂掉不影响主流程 */ }
}
