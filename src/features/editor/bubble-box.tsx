/** 光标旁浮层（RichEditor 的 bubbleMenu）的外框：定左右位置，离窗口边至少留 GUTTER。 */
import { computed, type JSX, View, windowSize } from "nsh";
import type { RichEditorSession } from "nsh/base";
import { type Rect, selectionRange } from "./selection";

/** 浮层离窗口左右边至少留多远（同回执的左右留白）。 */
const GUTTER = 16;
/** 宿主让浮层离窗口边至少留这么远：nsh 的 `DEFAULT_SNAP_TO_WINDOW_MARGIN`（nightly 2026-12-02 起为 8，之前是 0），本应用没改它。 */
const HOST_MARGIN = 8;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

function caretX(session: RichEditorSession): number | null {
  const r = session.pageCoordsAtPos(selectionRange(session).from) as Rect | null;
  return r ? r.x : null;
}

/** 浮层在这个窗口里能有的宽度：最宽 `width`，两边各留 GUTTER（窄窗口里 360 宽的编辑框放不下）。 */
export const fitWidth = (width: number) => Math.max(0, Math.min(width, windowSize().width - GUTTER * 2));

/**
 * 宿主把浮层的中点对齐光标，放不下时整个挪进窗口（离窗口边 HOST_MARGIN）。外面套一个不接点击的空盒子来定浮层的左右位置：
 * 给了 `caret` 时浮层左边对齐光标（离窗口左右边至少 GUTTER）：盒子最宽是「浮层宽 + GUTTER」的两倍，
 * 按宿主的放法算出盒子落在哪，再用左内边距把浮层推到光标处；没给时按锚点居中、左右各留 GUTTER。
 * `width` 要先用 `fitWidth` 收过，不然窄窗口里浮层会伸出窗口。
 */
export function BubbleBox(props: { width: number; caret?: RichEditorSession; children: JSX.Element }) {
  const box = computed(() => {
    const win = windowSize().width;
    const room = Math.max(0, win - HOST_MARGIN * 2);
    const x = props.caret ? caretX(props.caret) : null;
    if (x === null) {
      const width = Math.min(props.width + GUTTER * 2, room);
      return { width, padding: Math.max(0, (width - props.width) / 2) };
    }
    const width = Math.min(room, (props.width + GUTTER) * 2);
    const left = clamp(x - width / 2, HOST_MARGIN, Math.max(HOST_MARGIN, win - HOST_MARGIN - width));
    const target = clamp(x, GUTTER, Math.max(GUTTER, win - props.width - GUTTER));
    return { width, padding: clamp(target - left, 0, Math.max(0, width - props.width)) };
  });
  return (
    <View style={{ pointerEvents: "box-none", width: box().width, paddingLeft: box().padding }} class="items-start">
      {props.children}
    </View>
  );
}
