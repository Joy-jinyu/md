import type { EditorFoldRange } from "nsh/base";

const TOKENS = /"(?:\\[\s\S]|[^"\\])*"|\{\s*\}|\[\s*\]|[{}\[\],:]|[^\s{}\[\],:]+/g;
const MAX_INDENT = 100;
const MAX_VIEW_LENGTH = 1_000_000;

/** 只调整空白，保留大整数、重复的键和源码中的转义。 */
export function jsonViewSource(code: string): { text: string; folds: EditorFoldRange[]; valid: boolean } {
  try {
    JSON.parse(code);
  } catch {
    return { text: code, folds: [], valid: false };
  }
  const lines: string[] = [];
  const starts: number[] = [];
  const folds: EditorFoldRange[] = [];
  let line = "";
  let length = 0;
  const flush = () => {
    const row = "  ".repeat(starts.length) + line;
    lines.push(row);
    length += row.length + 1;
    line = "";
  };
  for (const [token] of code.matchAll(TOKENS)) {
    switch (token) {
      case "{":
      case "[":
        line += token;
        flush();
        starts.push(lines.length - 1);
        break;
      case "}":
      case "]":
        if (line) flush();
        folds.push({ startLine: starts.pop()!, endLine: lines.length });
        line = token;
        break;
      case ",":
        line += token;
        flush();
        break;
      case ":":
        line += ": ";
        break;
      default:
        line += token.startsWith("{") ? "{}" : token.startsWith("[") ? "[]" : token;
    }
    if (starts.length > MAX_INDENT || length > MAX_VIEW_LENGTH) return { text: code, folds: [], valid: true };
  }
  if (line) flush();
  return { text: lines.join("\n"), folds: folds.sort((a, b) => a.startLine - b.startLine), valid: true };
}
