import { joinEndings, splitEndings } from "../../doc/line-endings";
import { isEmptyParagraph } from "../../doc/to-markdown";
import type { PMNode } from "../../doc/types";
import { loadMarkdown } from "../editor/convert";
import { topBlocks } from "../editor/outline";

function plain(node: PMNode | undefined) {
  if (node?.type !== "paragraph" || !node.content?.length) return null;
  if (node.content.some((child) => child.type !== "text" || child.marks?.length)) return null;
  return node.content.map((child) => child.text).join("");
}

function editableSlices(markdown: string) {
  const { json, pending } = loadMarkdown(markdown);
  let at = pending.lead.length;
  return {
    nodes: json.content ?? [],
    slices: pending.slices.map((slice) => {
      const start = at;
      at += slice.text.length + slice.sep.length;
      return { ...slice, start };
    }),
  };
}

export interface AiSelection {
  markdown: string;
  text: string;
  start: number;
  end: number;
  first: number;
  last: number;
  whole: boolean;
}

/** 只处理能逐字映射回源码的普通段落，保留选区外的源文件字节。 */
export function captureAiSelection(markdown: string, doc: PMNode, from: number, to: number): AiSelection | null {
  const blocks = topBlocks(doc);
  const first = blocks.findIndex((block) => from > block.pos && from < block.pos + block.size);
  const last = blocks.findIndex((block) => to > block.pos && to < block.pos + block.size);
  if (first < 0 || last < first || from >= to) return null;
  const base = blocks.slice(0, first).filter((block) => !isEmptyParagraph(block.node)).length;
  const picked = blocks.slice(first, last + 1);
  const { nodes, slices } = editableSlices(markdown);
  const mapped = picked.map((block, i) => {
    const src = slices.find((slice) => slice.first === base + i && slice.count === 1 && !slice.raw);
    const text = plain(block.node);
    return src && text && src.text === text && plain(nodes[base + i]) === text ? src : null;
  });
  const startSlice = mapped[0];
  const endSlice = mapped[mapped.length - 1];
  if (!startSlice || !endSlice || mapped.some((slice) => !slice)) return null;
  const start = startSlice.start + from - blocks[first].pos - 1;
  const end = endSlice.start + to - blocks[last].pos - 1;
  const text = splitEndings(markdown).text.slice(start, end);
  const whole = start === startSlice.start && end === endSlice.start + endSlice.text.length;
  return text.trim() && text.length <= 12000 ? { markdown, text, start, end, first: base, last: base + picked.length - 1, whole } : null;
}

function isTaskList(node: PMNode) {
  return node.type === "taskList" && !!node.content?.length && node.content.every(
    (item) => item.type === "taskItem" && item.attrs?.checked !== true && item.content?.length === 1 && plain(item.content[0]) !== null,
  );
}

export function replaceAiSelection(selection: AiSelection, suggestion: string, tasks: boolean): string | null {
  const answer = suggestion.trim().replace(/\r\n/g, "\n");
  if (!answer || answer.length > 12000 || (tasks && !selection.whole)) return null;
  const source = splitEndings(selection.markdown);
  const next = joinEndings(source.text.slice(0, selection.start) + answer + source.text.slice(selection.end), source);
  const before = loadMarkdown(selection.markdown).json.content ?? [];
  const after = loadMarkdown(next).json.content ?? [];
  const tail = before.length - selection.last - 1;
  if (JSON.stringify(before.slice(0, selection.first)) !== JSON.stringify(after.slice(0, selection.first))) return null;
  if (tail && JSON.stringify(before.slice(-tail)) !== JSON.stringify(after.slice(-tail))) return null;
  const affected = after.slice(selection.first, after.length - tail);
  if (!affected.length || (tasks ? affected.length !== 1 || !isTaskList(affected[0]) : affected.some((node) => plain(node) === null))) return null;
  if (next !== selection.markdown && JSON.stringify(affected) === JSON.stringify(before.slice(selection.first, selection.last + 1))) return null;
  return next;
}
