/** 粘贴：剪贴板里是 Markdown 文本时按 Markdown 读成节点再插入，是多行代码时插成代码块，而不是一行一段地当字面文字贴进来。 */
import { log } from "../../log";
import { command, type RichClipboardContent, type RichEditorSession, type RichNodeJSON, type RichSliceJSON, setTextSelection } from "nsh/base";
import { isRelativeSrc } from "../../store/image-file";
import { loadMarkdown } from "./convert";

/** 行首的块记号：标题、列表、引用、代码围栏、表格行、分隔线。 */
const BLOCK_SYNTAX = /^ {0,3}(?:#{1,6} |[-*+] |\d+[.)] |> |```|~~~|\||(?:-{3,}|\*{3,}|_{3,})\s*$)/m;
/** 行内记号：粗体、行内代码、删除线、高亮、链接和图片。 */
const INLINE_SYNTAX = /\*\*[^*\n]+\*\*|`[^`\n]+`|~~[^~\n]+~~|==[^=\n]+==|!?\[[^\]\n]*\]\([^)\s]+\)/;
/**
 * 剪贴板的 HTML 里有这些标签，说明来源本身带格式（网页、Word、另一个富文本编辑器），照 HTML 贴。
 * 代码编辑器复制出来的 HTML 只有上色用的 div / span，那种按 Markdown 文本读。
 */
const FORMATTED_HTML = /<(?:h[1-6]|ul|ol|li|table|blockquote|strong|em|b|i|a|img|code|p)\b/i;
/** 文字里有一对代码围栏（结尾的记号和开头同一种，至少一样长）。 */
const FENCED_CODE = /^ {0,3}(([`~])\2{2,})[^\n]*\n[\s\S]*?^ {0,3}\1\2*[ \t]*$/m;
/** 代码编辑器（VS Code 等）复制出来的 HTML：整段 `white-space: pre` 的 div / span，没有 `<pre>`。`pre-wrap`、`pre-line` 是聊天气泡这类普通文字，不算。 */
const CODE_EDITOR_HTML = /white-space:\s*pre\s*(?:[;"'!]|$)/i;
/** 超过这么长的粘贴不猜是不是代码（不跑整段 JSON.parse 和围栏匹配），交回原来的处理。2026-12-07 headless 实测：98.9 万字的 JSON 整段粘贴 260 ms（测试「a very long paste」），离 nsh 每次 JS 调用 2000 ms 的预算很远。 */
const SNIFF_MAX_CHARS = 1_000_000;

/** 粘贴进来的图片只留这几种地址：http(s) 外链、相对路径（文档库里的图）、位图的 data:（随后存进文档库）。 */
const PASTED_IMAGE_SRC = /^(?:https?:\/\/|data:image\/(?:png|jpeg|gif|webp|avif);base64,)/i;

const keepPastedImage = (src: string) => PASTED_IMAGE_SRC.test(src.trim()) || isRelativeSrc(src);

function withoutUnsafeImages(nodes: RichNodeJSON[]): RichNodeJSON[] {
  return nodes
    .filter((n) => n.type !== "image" || keepPastedImage(String(n.attrs?.src ?? "")))
    .map((n) => (n.content ? { ...n, content: withoutUnsafeImages(n.content as RichNodeJSON[]) } : n));
}

/**
 * 接在编辑器的 transformPasted 上：网页、Word 里贴进来的 `<img src="javascript:…">`、`file:///…`、SVG 的 data: 这类图片节点直接丢掉，
 * 不让它们进正文（显示时本来也不加载，但会跟着存进 Markdown、导出进 HTML）。
 */
export function dropUnsafeImages(slice: RichSliceJSON): RichSliceJSON {
  return slice.content ? { ...slice, content: withoutUnsafeImages(slice.content) } : slice;
}

/** 多行文字整段是一个 JSON 对象或数组。 */
function isJsonText(text: string): boolean {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

/**
 * 不是 Markdown 的多行代码（从代码编辑器复制的、整段 JSON）：做成一个代码块。
 * 交给编辑器默认粘贴会一行一段，行首缩进存成 `&#32;`。整段 JSON 标上 json，别的不猜语言。
 */
function codeBlockFor(text: string, html: string): RichNodeJSON | null {
  const code = text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").replace(/\n+$/, "");
  if (!code.includes("\n")) return null;
  const json = isJsonText(code);
  if (!json && !CODE_EDITOR_HTML.test(html)) return null;
  return { type: "codeBlock", attrs: { language: json ? "json" : null, meta: null }, content: [{ type: "text", text: code }] } as RichNodeJSON;
}

/** 多行文字要有块记号才算 Markdown：只有行内记号的多行按 Markdown 读会把换行并成空格。单行有行内记号就算。 */
export const looksLikeMarkdown = (text: string) => BLOCK_SYNTAX.test(text) || (!text.trim().includes("\n") && INLINE_SYNTAX.test(text));

interface Resolved {
  parentOffset: number;
  start: number;
  end: number;
}

const caret = (session: RichEditorSession) => {
  const { anchor = 0, head = anchor } = session.selection;
  return { head, empty: anchor === head, at: session.resolve(head) as Resolved };
};

/**
 * 给要贴进来的几个块腾一个空块，光标放进去。
 * 直接往有字的块里插，第一个块会并进当前这一块、记号被吃掉（`intro` 后面贴 `## Sub` 成了 `introSub`，2026-11-24 审查时实测）。
 */
function openEmptyBlock(session: RichEditorSession) {
  if (!caret(session).empty) session.run(command("deleteSelection"));
  if (caret(session).at.end === caret(session).at.start) return;
  // 光标不在块首：从这里断开，后半截成了新的一块，光标在它开头
  if (caret(session).at.parentOffset > 0) session.run(command("splitBlock"));
  if (caret(session).at.end === caret(session).at.start) return;
  // 后半截还有字：再断一次，在它前面留出空块（空块里的位置是后半截开头往前 2）
  session.run(command("splitBlock"));
  session.run(setTextSelection(caret(session).head - 2));
}

/** 单独一段贴进行内时，两头的空格是用户选中带上的，Markdown 解析会去掉，补回来。 */
function withEdgeSpaces(text: string, inline: RichNodeJSON[]): RichNodeJSON[] {
  const lead = /^ +/.exec(text)?.[0] ?? "";
  const trail = /(?<=\S) +$/.exec(text)?.[0] ?? "";
  const space = (s: string): RichNodeJSON[] => (s === "" ? [] : [{ type: "text", text: s } as RichNodeJSON]);
  return [...space(lead), ...inline, ...space(trail)];
}

/** 按 Markdown 读出要插入的块；读不成、读出来是空的给 null（交回编辑器按纯文本贴）。 */
function markdownBlocks(text: string): RichNodeJSON[] | null {
  try {
    const blocks = (loadMarkdown(text).json.content ?? []) as RichNodeJSON[];
    return blocks.length > 0 ? blocks : null;
  } catch (e) {
    log.warn("paste as markdown failed, pasting as plain text", e);
    return null;
  }
}

/**
 * 接在编辑器的 handlePaste 上：返回 true 表示这次粘贴已经自己处理了。
 * 代码块里照原样贴；只有一段时插成行内内容（不新起段）；表格格子里放不下多个块，交回编辑器默认处理。
 * 剪贴板的 HTML 带格式时照 HTML 贴，除非文字里有代码围栏而 HTML 里没有 `<pre>`：那是聊天工具、网页把代码块渲染成了段落，HTML 已经丢了代码块。
 */
export function pasteMarkdown(session: RichEditorSession, clipboard: RichClipboardContent): boolean {
  const { text, html } = clipboard;
  if (text === "" || session.isActive("codeBlock")) return false;
  const sniff = text.length <= SNIFF_MAX_CHARS;
  const codeLostInHtml = sniff && FENCED_CODE.test(text) && !/<pre\b/i.test(html);
  if (html !== "" && FORMATTED_HTML.test(html) && !codeLostInHtml) return false;
  const markdown = looksLikeMarkdown(text);
  const code = markdown || !sniff ? null : codeBlockFor(text, html);
  const blocks = code ? [code] : markdown ? markdownBlocks(text) : null;
  if (!blocks) return false;
  const single = blocks.length === 1 && blocks[0].type === "paragraph";
  if (!single && session.isActive("table")) return false;
  // 钩子在编辑器处理粘贴的途中被问到，文档等它答完再改
  setTimeout(() => {
    if (!single) openEmptyBlock(session);
    const content = single ? withEdgeSpaces(text, (blocks[0].content ?? []) as RichNodeJSON[]) : blocks;
    // 插不进去就退回按纯文本贴，不能让这次粘贴凭空没了
    if (!session.insertContent(content)) session.pasteText(text);
  }, 0);
  return true;
}
