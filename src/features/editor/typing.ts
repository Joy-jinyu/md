/**
 * 打字时把写完整的 Markdown 写法换成对应的节点：任务项 `[ ] `、链接 `[字](地址)`、图片 `![说明](地址)`、行内公式 `$式子$`、脚注引用 `[^标签]`、
 * 段首的脚注定义 `[^标签]: `、公式块 `$$` 加回车、Mermaid 围栏 ```` ```mermaid ```` 加回车、先成对再填字的行内代码。
 * 这几种编辑器的输入规则做不了（规则给不了随输入变的属性，也换不成原子节点），所以在文档改动后由 JS 补；
 * 不补的话它们留成字面文字，保存时被加上转义（`\[字](地址)`），再打开就不是用户写的意思了。
 */
import { chain, command, deleteRange, insertContent, insertContentAt, type RichEditorSession, setLink, setMark, setMeta, setTextSelection, updateAttributes } from "nsh/base";
import { buildIndex } from "./doc-index";
import type { Node } from "./outline";

/** `session.resolve` 给的位置信息里用到的几项；`start` / `end` 是所在文本块内容的两端。 */
interface Resolved {
  depth: number;
  parentOffset: number;
  parent: string;
  start: number;
  end: number;
}

interface Found {
  start: number;
  node: { content?: unknown[] };
}

const resolve = (session: RichEditorSession, pos: number) => session.resolve(pos) as Resolved;

const TASK = /^\[( |x|X)\] $/;
/** 结尾刚写完的 `[字](地址)` 或 `![说明](地址)`；地址里不能有空格和括号。 */
const LINK = /(!?)\[([^[\]\n]*)\]\(([^()\s]+)\)$/;
const MATH_FENCE = "$$";
const MERMAID_FENCE = "```mermaid";
/**
 * 结尾的 `$式子$`（照 Typora 和 pandoc）：开头的 `$` 后面、收尾的 `$` 前面都不能是空白（`$5 and $10` 因此不转），不认 `$$`，
 * 开头的 `$` 前面紧挨着反斜杠或字母数字时不算（`a$b$`）。收尾后紧跟数字的（`$5-$10`）由 NOT_AFTER_MATH 拦下。
 */
const INLINE_MATH = /(?:^|[^\\A-Za-z0-9$])\$([^\s$](?:[^$\n]*[^\s$\\])?)\$$/;
/** 收尾的 `$` 后面紧跟数字（`$5-$10`）就不是公式：等它后面的下一个字，是这些字时不转。 */
const NOT_AFTER_MATH = /[\d$]/;
/** 结尾的 `[^标签]`，后面可能还跟着刚打的一个不是冒号的字；标签的写法同 doc-index 的脚注定义。 */
const FOOTNOTE_REF = /(?:^|[^\\])\[\^([^\]\s]+)\]([^:]?)$/;
const FOOTNOTE_DEF = /^\[\^[^\]\s]+\]: $/;

/** 要记下位置的亲手打的字：反引号、`$`、`]`。 */
const COUNTED = "`$]";

/** 记最近多少次修订的光标位置：够从 onChange 往回找到它上一次修订就行。 */
const REMEMBERED = 16;

/**
 * 按修订号记光标位置，分辨「刚打了一个字」和「刚按了回车」。
 * 只在这两种时候转换：删除、撤销、粘贴、挪光标、换块类型都不算，不然退格删到 `)` 后面、或者光标没动的改动也会被转掉。
 * 要按修订号查、不能只看「最近两次」：一次按键后面可能紧跟着别的修订（斜杠菜单在网址的 `/` 后面关掉自己就是一次），
 * 等 onChange 到的时候「最近一次」已经不是打字那一次了。
 */
export function createTypedTracker() {
  const heads = new Map<number, number>();
  /**
   * 当前文本块里亲手打的、还没用掉的反引号、`$`、`]` 各在哪个位置。只有亲手打的才拿来收尾转换：
   * 文档里本来就有的这些字是作者转义过的字面文字（编辑器里看不到反斜杠），不能被后来打的字凑成一对转掉。
   * 要记位置、不能只数个数：段尾打的 `$5-$10` 不能让段首本来就有的 `\$HOME\$` 变成公式。
   */
  let typed: { block: number; size: number; spots: { ch: string; at: number }[] } = { block: -1, size: 0, spots: [] };
  const spotsIn = (block: number) => (typed.block === block ? typed.spots : []);
  /** 最近一次亲手打的那一个字和它所在的文本块。 */
  let last = { ch: "", block: -1 };
  return {
    /**
     * 每次文档改动先报一次光标 `head` 和所在文本块的长度：块变长了，就是光标前面刚进来了这么多字（打字、输入法上屏、粘贴），
     * 记着的、在插入处之后的字跟着往后挪；块变短了（往后删、剪切）就全部忘掉。
     */
    sync(block: number, head: number, size: number) {
      if (typed.block !== block) return;
      const grown = size - typed.size;
      if (grown < 0) return this.forget();
      const spots = typed.spots.map((spot) => (spot.at >= head - grown ? { ...spot, at: spot.at + grown } : spot));
      typed = { block, size, spots };
    },
    /** 在起点为 `block`、长 `size` 的文本块里、位置 `at` 上刚亲手打了一个字 `ch`（先 `sync` 过）。换了块就从头记。 */
    typedChar(ch: string, block: number, at: number, size: number) {
      last = { ch, block };
      const spots = spotsIn(block);
      typed = { block, size, spots: COUNTED.includes(ch) ? [...spots, { ch, at }] : spots };
    },
    /** 删了字或撤销过：之前记的亲手打的字可能已经不在了，全部忘掉。 */
    forget() {
      typed = { block: -1, size: 0, spots: [] };
      last = { ch: "", block: -1 };
    },
    /** 最近一次亲手打的字是不是这一块里的 `ch`；问过一次就忘掉。 */
    lastTyped(ch: string, block: number) {
      const was = last.ch === ch && last.block === block;
      last = { ch: "", block: -1 };
      return was;
    },
    /** 这一块里位置 `at` 上的 `ch` 是不是亲手打的。 */
    typedAt(ch: string, block: number, at: number) {
      return spotsIn(block).some((spot) => spot.ch === ch && spot.at === at);
    },
    /** 转换成功后报：`from`–`to` 这段换成了长 `size` 的内容，段里记着的字用掉，后面的跟着挪。总是返回 true，方便接在 `session.run` 后面。 */
    collapse(block: number, from: number, to: number, size: number) {
      const spots = spotsIn(block).filter((spot) => spot.at < from || spot.at >= to);
      const delta = size - (to - from);
      typed = { block, size: typed.size + delta, spots: spots.map((spot) => (spot.at >= to ? { ...spot, at: spot.at + delta } : spot)) };
      return true;
    },
    /** 修订事件和 onChange 都来报：这次修订之后光标在哪。同一次修订只记第一回。 */
    note(head: number, revision: number) {
      if (heads.has(revision)) return;
      heads.set(revision, head);
      if (heads.size > REMEMBERED) heads.delete(Math.min(...heads.keys()));
    },
    /** 这次修订里光标往后走了几格：打一个字是 1，回车新起一段是 2；上一次修订没记到就是 0。 */
    advance(revision: number) {
      const now = heads.get(revision);
      const before = heads.get(revision - 1);
      return now === undefined || before === undefined ? 0 : now - before;
    },
    /** 和记到的最近一次更早的修订比，光标挪了几格：编辑器自带的规则转换时中间的修订可能没记到，`advance` 就是 0。 */
    moved(revision: number) {
      const now = heads.get(revision);
      const earlier = [...heads.keys()].filter((r) => r < revision);
      return now === undefined || earlier.length === 0 ? 0 : now - (heads.get(Math.max(...earlier)) ?? now);
    },
  };
}

/**
 * 无序列表唯一一项开头的 `[ ] ` / `[x] `：换成任务项。
 * 列表里还有别的项时不换（一个列表在编辑器里不能半是任务半不是）；项在有序列表里也不换。
 * 段首的 `[ ] ` 不用管，编辑器自带的规则会转。
 */
function taskItem(session: RichEditorSession, here: Resolved, head: number, before: string): boolean {
  const match = TASK.exec(before);
  if (!match || here.parent !== "paragraph" || head !== here.end) return false;
  const item = session.findParentNode("listItem") as Found | null;
  const list = session.findParentNode("bulletList") as Found | null;
  if (!item || !list || item.start + 1 !== here.start || (list.node.content ?? []).length !== 1) return false;
  // 最里面那层列表得是无序的：有序列表套在无序列表里时，往外找也能找到一个无序列表
  const ordered = session.findParentNode("orderedList") as Found | null;
  if (ordered && ordered.start > list.start) return false;
  const steps = [deleteRange({ from: here.start, to: head }), command("toggleTaskList")];
  if (match[1] !== " ") steps.push(updateAttributes("taskItem", { checked: true }));
  return session.run(chain(steps));
}

export type TypedTracker = ReturnType<typeof createTypedTracker>;

/** 这段文字里反引号是单数个：光标在一段还没写完的行内代码里。 */
const insideOpenCode = (text: string) => (text.match(/`/g) ?? []).length % 2 === 1;

function linkOrImage(session: RichEditorSession, head: number, before: string): boolean {
  const match = LINK.exec(before);
  if (!match || session.isActive("link") || insideOpenCode(before.slice(0, match.index))) return false;
  const [whole, bang, label, target] = match;
  const from = head - whole.length;
  // 前面夹着行内公式这类不是文字的节点时，文字长度和位置对不上，对不上就不动
  if (from < 0 || session.textBetween(from, head, "\n") !== whole) return false;
  if (bang === "!") {
    const image = { type: "image", attrs: { src: target, alt: label, title: null } };
    return session.run(chain([deleteRange({ from, to: head }), insertContent(image)]));
  }
  if (label === "") return false;
  // 只删掉 `[` 和 `](地址)`，链接文字留在原处加上链接：文字里的加粗、行内代码不会丢
  const labelEnd = from + 1 + label.length;
  return session.run(
    chain([
      deleteRange({ from: labelEnd, to: head }),
      deleteRange({ from, to: from + 1 }),
      setTextSelection(from, labelEnd - 1),
      setLink({ href: target }),
      setTextSelection(labelEnd - 1),
    ]),
  );
}

/** 还没写完的链接写法：`[` 没有收尾，或 `](` 后面的地址还没收尾。 */
const insideOpenLink = (text: string) => /\[[^\]]*$|\]\([^)]*$/.test(text);

/** `from`–`to` 之间有没有已经是行内代码或链接的字：这样的字里写的 `$` 不是公式。 */
function hasCodeOrLink(session: RichEditorSession, from: number, to: number): boolean {
  for (let pos = from; pos < to; pos++) {
    const marks = (session.nodeAt(pos)?.marks ?? []) as { type: string }[];
    if (marks.some((mark) => mark.type === "code" || mark.type === "link")) return true;
  }
  return false;
}

/**
 * 起点为 `block` 的文本块里 `end` 之前的文字 `text` 结尾是写完的 `$式子$`：换成行内公式，和斜杠菜单「行内公式」插的是同一种节点。
 * 调用方得先确认收尾的 `$` 后面不是数字（刚打的下一个字、或者回车换了段）。开头和收尾的 `$` 都得是亲手打的。
 */
function inlineMathAt(session: RichEditorSession, tracker: TypedTracker, block: number, end: number, text: string): boolean {
  const match = INLINE_MATH.exec(text);
  if (!match) return false;
  const tex = match[1];
  const lead = text.slice(0, text.length - tex.length - 2);
  if (insideOpenCode(lead) || insideOpenLink(lead)) return false;
  const from = end - tex.length - 2;
  if (!tracker.typedAt("$", block, from) || !tracker.typedAt("$", block, end - 1)) return false;
  if (from < 0 || session.textBetween(from, end, "\n") !== `$${tex}$` || hasCodeOrLink(session, from, end)) return false;
  // 插入后光标会停在公式后面：放回原处（`$式子$` 收成一个节点，往前挪 tex.length + 1 格）
  const { anchor = 0, head = anchor } = session.selection;
  const node = { type: "mathInline", attrs: { tex } };
  // 转换单独成一步撤销：撤销一次只退回字面的 `$式子$`，不连前面打的字一起撤掉。
  // `closeHistory$` 是 ProseMirror history 插件的键名，.nsh/types 里没写（nsh 0.7.0 实测有效，升级后看撤销用例）
  const steps = [setMeta("closeHistory$", true), deleteRange({ from, to: end }), insertContentAt(from, node), setTextSelection(head - tex.length - 1)];
  return session.run(chain(steps)) && tracker.collapse(block, from, end, 1);
}

/**
 * 刚在 `$式子$` 后面打进了 `inserted` 个字（一次打一个，或输入法一次上屏几个、粘贴一段）：
 * 第一个字不是数字就转公式，打进来的字留在公式后面。
 */
function inlineMath(session: RichEditorSession, tracker: TypedTracker, here: Resolved, head: number, before: string, inserted: number): boolean {
  if (before.length <= inserted || NOT_AFTER_MATH.test(before[before.length - inserted]) || session.isActive("link")) return false;
  return inlineMathAt(session, tracker, here.start, head - inserted, before.slice(0, -inserted));
}

/**
 * 刚打完收尾的 `$`，接着一次进来好几个字（输入法上屏「是的」、粘贴）：按刚进来的第一个字判断要不要转。
 * 这种改动的修订号常常没记全，算不出进来了几个字，所以看最后一个 `$` 后面的字；进来的字里本身有 `$` 时不转。
 */
function inlineMathAfterInsert(session: RichEditorSession, tracker: TypedTracker, here: Resolved, head: number, before: string): boolean {
  if (!tracker.lastTyped("$", here.start)) return false;
  const inserted = before.length - 1 - before.lastIndexOf("$");
  return inserted > 0 && inserted < before.length && inlineMath(session, tracker, here, head, before, inserted);
}

/** 在 `$式子$` 后面按了回车（光标往后走 `advance` 格：段落拆开是 2，列表项拆开是 4）：上一块结尾的公式也转。 */
function inlineMathAbove(session: RichEditorSession, tracker: TypedTracker, here: Resolved, advance: number): boolean {
  if (here.start - advance < 1) return false;
  const above = resolve(session, here.start - advance);
  if (above.parent !== "paragraph" && above.parent !== "heading") return false;
  return inlineMathAt(session, tracker, above.start, above.end, session.textBetween(above.start, above.end, "\n"));
}

/**
 * 结尾刚写完的 `[^标签]`：换成脚注引用，和菜单「脚注」插的是同一种节点。
 * 段首的要等下一个字：跟着冒号是在写脚注定义 `[^标签]: `，留成文字；跟着别的字才转，那个字留在引用后面。
 */
function footnoteRef(session: RichEditorSession, tracker: TypedTracker, here: Resolved, head: number, before: string): boolean {
  const match = FOOTNOTE_REF.exec(before);
  if (!match || session.isActive("link")) return false;
  const [, label, after] = match;
  const ref = `[^${label}]`;
  const lead = before.slice(0, before.length - after.length - ref.length);
  // 还没写完的链接文字里的 `[^1]` 不转，同行内公式
  if (insideOpenCode(lead) || insideOpenLink(lead)) return false;
  const from = head - after.length - ref.length;
  // 收尾的 `]` 得是亲手打的：段首本来就有的 `\[^1]` 后面接着打字不转
  if (!tracker.typedAt("]", here.start, from + ref.length - 1)) return false;
  // 标签不是纯数字时，要文档里已经有它的定义才转：`[^abc]` 这种正文里的写法（比如正则）不能成了找不到定义的脚注
  if (!/^\d+$/.test(label) && !buildIndex(session.getJSON() as Node).footnotes.has(label)) return false;
  const atStart = from === here.start && here.parent === "paragraph";
  if (atStart !== (after !== "") || session.textBetween(from, head, "\n") !== ref + after) return false;
  if (hasCodeOrLink(session, from, from + ref.length)) return false;
  const done = session.run(
    chain([
      deleteRange({ from, to: from + ref.length }),
      setTextSelection(from),
      insertContent({ type: "footnoteRef", attrs: { label } }),
      setTextSelection(from + 1 + after.length),
    ]),
  );
  return done && tracker.collapse(here.start, from, from + ref.length, 1);
}

/**
 * 顶层一段里只打了 `[^标签]: `：换成脚注定义块（和菜单「脚注」补的定义行一样是原文块），返回它的位置，
 * 交给原文编辑框接着写；定义里的 Markdown 原样留在源码里，不经过编辑器的格式。
 */
function footnoteDef(session: RichEditorSession, tracker: TypedTracker, here: Resolved, head: number, before: string): number | null {
  if (!FOOTNOTE_DEF.test(before) || here.parent !== "paragraph" || here.depth !== 1 || head !== here.end) return null;
  const close = here.start + before.length - 3;
  if (!tracker.typedAt("]", here.start, close)) return null;
  const pos = here.start - 1;
  const block = { type: "rawBlock", attrs: { src: before.trimEnd() } };
  return session.run(insertContentAt({ from: pos, to: here.end + 1 }, block)) && tracker.collapse(here.start, close, close + 1, 0) ? pos : null;
}

/** 结尾是一对反引号包着的字，后面刚跟了一个不是反引号的字。 */
const CLOSED_CODE = /`([^`\n]+)`[^`]$/;

/**
 * 先打一对反引号、再回到中间填字的写法：编辑器自带的规则只认「刚打下收尾的那个反引号」，这种写法它转不了。
 * 等收尾的反引号后面再打一个字（空格、标点都行）时补转；那个字留在代码外面。
 * 只转这一块里刚打出来的那一对：文档里本来就有的字面反引号（用户特意转义的）不动，撤销回来的也不再转。
 */
function closedCode(session: RichEditorSession, tracker: TypedTracker, here: Resolved, head: number, before: string): boolean {
  const match = CLOSED_CODE.exec(before);
  if (!match || insideOpenCode(before.slice(0, match.index))) return false;
  const from = head - match[0].length;
  if (from < 0 || session.textBetween(from, head, "\n") !== match[0]) return false;
  const close = from + 1 + match[1].length;
  if (!tracker.typedAt("`", here.start, from) || !tracker.typedAt("`", here.start, close)) return false;
  const done = session.run(
    chain([
      deleteRange({ from: close, to: close + 1 }),
      deleteRange({ from, to: from + 1 }),
      setTextSelection(from, close - 1),
      setMark("code"),
      setTextSelection(close),
    ]),
  );
  return done && tracker.collapse(here.start, close, close + 1, 0) && tracker.collapse(here.start, from, from + 1, 0);
}

/** 顶层一段只写了 `$$`，回车后光标在紧跟着的空段里：删掉那一段，交给公式编辑框。 */
function mathFence(session: RichEditorSession, here: Resolved): boolean {
  if (here.parent !== "paragraph" || here.depth !== 1 || here.parentOffset !== 0 || here.end !== here.start) return false;
  const beforeBlock = here.start - 2;
  if (beforeBlock < 1) return false;
  const above = resolve(session, beforeBlock);
  if (above.parent !== "paragraph" || above.depth !== 1) return false;
  if (session.textBetween(above.start, above.end, "\n") !== MATH_FENCE) return false;
  return session.run(deleteRange({ from: above.start - 1, to: above.end + 1 }));
}

/**
 * 编辑器自带的规则刚把顶层一段 ```` ```mermaid ```` 换成了空代码块（光标正好退回围栏那么多格）：
 * 换回空段，交给 Mermaid 编辑框，和斜杠菜单「Mermaid 图」一样；不然它整场都是代码块，重新打开才成图。
 */
function mermaidFence(session: RichEditorSession, here: Resolved, moved: number): boolean {
  if (moved !== -MERMAID_FENCE.length || here.parent !== "codeBlock" || here.depth !== 1 || here.end !== here.start) return false;
  const attrs = session.nodeAt(here.start - 1)?.attrs as { language?: unknown; meta?: unknown } | undefined;
  if (attrs?.language !== "mermaid" || attrs.meta) return false;
  return session.run(command("setParagraph"));
}

/** "mathBlock" / "diagram"：调用方该打开插入它的编辑框；`footnoteAt`：调用方该打开这个位置上的脚注定义块的原文编辑框，源码是 `source`。 */
export type TypedResult = "mathBlock" | "diagram" | "done" | { footnoteAt: number; source: string } | null;

/** 文档改动后调。`tracker` 记着这次修订里光标往后走了几格（见 `createTypedTracker`）。 */
export function convertTyped(session: RichEditorSession, tracker: TypedTracker, revision: number): TypedResult {
  const advance = tracker.advance(revision);
  if (session.redoDepth > 0 || tracker.moved(revision) < 0) tracker.forget();
  // 输入法组字中的字还没进文档；重做栈不空说明这次改动是撤销出来的
  if (session.composing || session.redoDepth > 0) return null;
  const { anchor = 0, head = anchor } = session.selection;
  const here = resolve(session, head);
  tracker.sync(here.start, head, here.end - here.start);
  if (anchor !== head) return null;
  if (advance < 1 && mermaidFence(session, here, tracker.moved(revision))) return "diagram";
  if (session.isActive("codeBlock") || session.isActive("code")) return null;
  if (here.parentOffset === 0 && (advance === 2 || advance === 4)) {
    if (advance === 2 && mathFence(session, here)) return "mathBlock";
    return inlineMathAbove(session, tracker, here, advance) ? "done" : null;
  }
  if (here.parent !== "paragraph" && here.parent !== "heading") return null;
  const before = session.textBetween(here.start, head, "\n");
  if (advance !== 1) return inlineMathAfterInsert(session, tracker, here, head, before) ? "done" : null;
  tracker.typedChar(before.slice(-1), here.start, head - 1, here.end - here.start);
  const footnoteAt = footnoteDef(session, tracker, here, head, before);
  if (footnoteAt !== null) return { footnoteAt, source: before };
  const converted =
    taskItem(session, here, head, before) ||
    linkOrImage(session, head, before) ||
    inlineMath(session, tracker, here, head, before, 1) ||
    footnoteRef(session, tracker, here, head, before) ||
    closedCode(session, tracker, here, head, before);
  return converted ? "done" : null;
}
