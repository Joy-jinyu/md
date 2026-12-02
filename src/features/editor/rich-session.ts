/** 把一篇 Markdown 读进编辑器会话，以及会话上挂的插件。 */
import { createRichEditor, defineExtension, link, RichEditorPlugin, type RichEditorSession, setMeta, suggestion } from "nsh/base";
import { CODE_FOLD_KEY } from "./code-fold";
import { bindOrigin, dumpMarkdown, loadMarkdown } from "./convert";
import { ImageView } from "./ImageView";
import { carriesDataImages, storeDataImages } from "./images";
import { NODE_VIEWS } from "./node-views";
import { pasteMarkdown } from "./paste";
import { editorExtensions } from "./schema";
import { shortcutsExtension } from "./shortcuts";
import { currentDoc, trackDoc } from "./doc-json";

/** 各插件的键：斜杠菜单和 emoji 补全的状态、查找高亮、专注模式的明暗、代码高亮都按键存取。 */
export const SLASH_KEY = "slash";
export const FIND_KEY = "mdFind";
export const FOCUS_KEY = "mdFocus";
export const CODE_KEY = "mdCode";
export const EMOJI_KEY = "emoji";

/** 记住最近几次整篇替换前后的原文配对；每份带整篇原文，不按撤销历史的 100 步留。 */
const MAX_REPLACED_ORIGINS = 20;

/** 读进编辑器的一篇文档。 */
export interface RichOpened {
  session: RichEditorSession;
  /** 截获快捷键的插件，由编辑页接上处理函数。 */
  keys: RichEditorPlugin;
  /** 只在表格内截获加行、加列的快捷键。 */
  tableKeys: RichEditorPlugin;
  /** 写回 Markdown。 */
  dump: () => string;
  /** 换成另一份 Markdown（从源码视图切回来时用）；撤销历史不断。读不进时抛错，会话不变。 */
  load: (markdown: string) => void;
  replaceMarkdown: (before: string, after: string) => void;
}

/** 把 Markdown 读进一个新会话；转换层或 schema 不认时抛错，由调用方退到源码方式。 */
export function openRich(markdown: string): RichOpened {
  const first = loadMarkdown(markdown);
  const keys = new RichEditorPlugin("mdKeys");
  const tableKeys = new RichEditorPlugin("mdTableKeys");
  // 自己的插件要排在 StarterKit 的键表前面才收得到 Enter、Tab、Mod-Enter 这些键（nsh 0.6.0 实测），所以经一个高优先级的扩展挂上去
  const plugins = defineExtension({
    name: "mdPlugins",
    priority: 2000,
    addProseMirrorPlugins: () => [
      suggestion({ key: SLASH_KEY, char: "/", anyPrefix: true, captureKeys: ["ArrowUp", "ArrowDown", "Enter", "Tab"] }),
      suggestion({ key: EMOJI_KEY, char: ":", anyPrefix: true, captureKeys: ["ArrowUp", "ArrowDown", "Enter", "Tab"] }),
      keys,
      tableKeys,
      new RichEditorPlugin(FIND_KEY),
      new RichEditorPlugin(FOCUS_KEY),
      new RichEditorPlugin(CODE_KEY),
      new RichEditorPlugin(CODE_FOLD_KEY),
    ],
  });
  const session = createRichEditor({
    content: first.json,
    format: "json",
    extensions: [...editorExtensions({ ...NODE_VIEWS, image: ImageView }), shortcutsExtension(), plugins],
    plugins: [link()],
  });
  trackDoc(session);
  keys.handlePaste((_slice, clipboard) => {
    // 编辑器按 HTML 贴完以后再把里面的 data: 图片存进文档库（钩子在粘贴途中被问到，文档等它答完才改）
    if (carriesDataImages(clipboard)) storeDataImages(session);
    return pasteMarkdown(session, clipboard);
  });
  const { dump, load, replaceMarkdown } = markdownOrigins(session, first.pending);
  return { session, keys, tableKeys, dump, load, replaceMarkdown };
}

type Origin = ReturnType<typeof bindOrigin>;

/** 顶层块对上最多的那份原文；平手留 `current`。 */
function bestOrigin(session: RichEditorSession, current: Origin, candidates: Origin[]): Origin {
  const blocks = (session.getJSON().content ?? []).map((node) => JSON.stringify(node));
  const score = (candidate: Origin) => {
    const keys = new Set(candidate.keys);
    return blocks.filter((block) => keys.has(block)).length;
  };
  let best = { origin: current, score: score(current) };
  for (const candidate of candidates) {
    const s = score(candidate);
    if (s > best.score) best = { origin: candidate, score: s };
  }
  return best.origin;
}

/** 会话和原文的配对：写回 Markdown、整篇换内容、AI 整篇替换（撤销能写回替换前的原字节）。 */
function markdownOrigins(session: RichEditorSession, pending: ReturnType<typeof loadMarkdown>["pending"]) {
  let origin = bindOrigin(pending, session.getJSON());
  /** 整篇替换前后各一份原文配对，撤销、重做时从里面挑。 */
  let replaced: Origin[] = [];
  const remember = (saved: Origin) => {
    replaced = [...replaced, saved].slice(-MAX_REPLACED_ORIGINS);
  };
  const bindMarkdown = (next: string) => {
    const { json, pending } = loadMarkdown(next);
    session.setContent(json, "json");
    origin = bindOrigin(pending, session.getJSON());
  };
  // 撤销、重做跨过整篇替换时换成顶层块对上最多的那份原文。按块打分而不是整篇比对：
  // 事件在 JS 下一轮才到，到时用户可能已经接着打了字，整篇已经和撤销那一刻不同
  session.on("transaction", (value) => {
    const tr = value as { docChanged?: boolean; origin?: string };
    if (!replaced.length || !tr.docChanged || tr.origin !== "history") return;
    origin = bestOrigin(session, origin, replaced);
  });
  const load = (next: string) => {
    bindMarkdown(next);
    replaced = [];
  };
  const dump = () => dumpMarkdown(currentDoc(session), origin);
  const replaceMarkdown = (before: string, after: string) => {
    const beforeJson = session.getJSON();
    remember(bindOrigin(loadMarkdown(before).pending, beforeJson));
    session.run(setMeta("closeHistory$", true));
    bindMarkdown(after);
    session.run(setMeta("closeHistory$", true));
    remember(origin);
  };
  return { dump, load, replaceMarkdown };
}
