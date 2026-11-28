/**
 * 应用里唯一写控制台的地方：其余代码一律走 `log.*`，以后要接错误上报只改这里。
 * 每次调用时才去取 `console.*`，测试里临时替换 console 也能截到。
 */
type Write = (what: string, ...details: unknown[]) => void;

export const log: { error: Write; warn: Write; debug: Write } = {
  error: (what, ...details) => console.error(what, ...details),
  warn: (what, ...details) => console.warn(what, ...details),
  debug: (what, ...details) => console.debug(what, ...details),
};
