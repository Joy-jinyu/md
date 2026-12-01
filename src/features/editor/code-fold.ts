import { signal } from "nsh";
import { type RichDecoration, type RichEditorSession, setTextSelection } from "nsh/base";
import { blockRect, type Rect, selectionRange } from "./selection";

export const CODE_FOLD_KEY = "mdCodeFold";

export function createCodeFold(session: RichEditorSession) {
  const placed = signal<{ pos: number; rect: Rect }[]>([]);
  const ranges = new Map<number, { end: number; previewEnd: number }>();
  let previousHead = selectionRange(session).head;

  const paint = () => {
    const decorations: RichDecoration[] = [];
    for (const [from, { end }] of ranges) {
      decorations.push({ kind: "node", from, to: end, attrs: { class: "max-h-12 overflow-hidden" } });
    }
    session.setDecorations(CODE_FOLD_KEY, decorations);
  };
  const toggle = (pos: number, range?: { end: number; previewEnd: number }) => {
    if (ranges.has(pos)) ranges.delete(pos);
    else if (range) {
      if (selectionRange(session).head > range.previewEnd) session.run(setTextSelection(pos + 1, pos + 1));
      ranges.set(pos, range);
    }
    previousHead = selectionRange(session).head;
    paint();
  };
  const reset = () => {
    if (!ranges.size) return;
    // 正文改动可能移动或删除代码块，清掉按旧位置记录的折叠。
    ranges.clear();
    paint();
    placed.set([]);
  };
  const measure = () => {
    if (!ranges.size && !placed().length) return;
    const { head } = selectionRange(session);
    if (head !== previousHead) {
      previousHead = head;
      for (const [pos, { end }] of ranges) {
        if (head > pos && head < end) toggle(pos);
      }
    }
    placed.set([...ranges.keys()].flatMap((pos) => {
      const rect = blockRect(session, pos);
      return rect ? [{ pos, rect }] : [];
    }));
  };

  return {
    placed,
    isFolded: (pos: number) => placed().some((fold) => fold.pos === pos),
    toggle,
    measure,
    reset,
  };
}
