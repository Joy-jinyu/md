/**
 * 盖在正文上、跟着滚动的两样东西（放进 RichEditor 的 contentLayer）：
 * 提示块左上角的类型标签，和光标所在代码块右上角的「语言 / 复制 / 全屏」；还量出光标所在表格的位置给表格工具条用。
 * 位置用 nodeRect 现量：选区或文档变了（编辑页每次修订调 `sync` / `docChanged`）、编辑器大小变了（编辑器的 onLayout 调 `sync`）就重量。
 * 提示块在哪儿不在每次按键时整篇重找：整篇 getJSON 在 30 万字符的文档上一次约 87ms（2026-11-30 web host 实测），
 * 按键时按改动前的选区和文档大小把后面的提示块平移，核对不上才整篇重找；停手后编辑页用 `alertsIn` 交来整篇文档，补上新出现的提示块。
 */
import { log } from "../../log";
import { cleanup, effect, keymap, signal, Text, untracked, View } from "nsh";
import { type RichEditorSession, Select, type SelectItem, setNodeAttribute, setTextSelection } from "nsh/base";
import { t } from "../../i18n";
import { writeClipboard } from "../../ui/clipboard";
import { Icon } from "../../ui/icon";
import { tip } from "../../ui/tooltip";
import { openFullView } from "./BlockFullView";
import { createCodeFold } from "./code-fold";
import { codeViewer } from "./code-viewers";
import { ALERT_KINDS } from "./commands";
import { nodeViewsLaidOut } from "./doc-index";
import { toKeymapName } from "./keys";
import { eachNode, type Node, nodeSize, textOf } from "./outline";
import { blockRect, type Rect, selectionRange } from "./selection";
import { currentDoc } from "./doc-json";

/** 选语言菜单里的「纯文本」：编辑器里语言是 null。 */
const PLAIN = "__plain";
const LANGUAGES: SelectItem[] =
  ["js", "ts", "json", "python", "bash", "html", "css", "markdown", "go", "rust", "java", "c", "cpp", "sql", "yaml"].map((value) => ({ value, title: value }));

/** 「已复制」「已选中」留多久（毫秒）。 */
const COPIED_MS = 1500;

/** 提示块类型 → 标签字色；标签文字取命令表的 ALERT_KINDS（不只靠颜色：标签上有字）。 */
const ALERT_COLOR: Record<string, string> = {
  note: "text-alert-note",
  tip: "text-alert-tip",
  important: "text-alert-important",
  warning: "text-alert-warning",
  caution: "text-alert-caution",
};
const ALERT_LABEL = new Map<string, () => string>(ALERT_KINDS.map((k) => [k.alert, () => k.label]));

/** 滚动停下多久后重量位置（毫秒）：滚到的块要过一两帧才挂上。 */
const SCROLL_SETTLE = 120;

interface Placed {
  pos: number;
  rect: Rect;
}

interface CodeAt extends Placed {
  end: number;
  language: string | null;
  text: string;
}

interface Found {
  pos: number;
  node: Node;
}

interface AlertAt {
  pos: number;
  alert: string;
}

function alertPositions(doc: Node): AlertAt[] {
  const out: AlertAt[] = [];
  eachNode(doc, (node, pos) => {
    const alert = node.type === "blockquote" ? node.attrs?.alert : null;
    if (typeof alert === "string" && ALERT_LABEL.has(alert)) out.push({ pos, alert });
  });
  return out;
}

export function createBlockOverlays(session: RichEditorSession) {
  const alerts = signal<(Placed & { alert: string })[]>([]);
  const code = signal<CodeAt | null>(null);
  const fold = createCodeFold(session);
  /** 光标所在表格的位置：表格工具条贴在它上面。 */
  const table = signal<Placed | null>(null);
  /** 按了「复制」之后按钮上的回执：复制成了，或者没有剪贴板权限、改成选中了代码。 */
  const copied = signal<"copied" | "selected" | null>(null);
  /** 语言列表开着没有：命令「设置代码块语言」从键盘打开它。 */
  const languageOpen = signal(false);
  let known: AlertAt[] = [];
  /** 整篇重找一遍才可信（刚打开、平移核对不上）。 */
  let stale = true;
  /** 上次量过之后文档改过，要按 `before` 平移。 */
  let moved = false;
  /** 上次量时的选区和文档大小：下一次改动就发生在这个选区里（打字、粘贴、删选中的字）。 */
  let before = { from: 0, to: 0, size: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  /** 改动落在 `before` 的选区里：选区之前的提示块不动，之后的挪文档大小的差；每个都核对一下那儿还是同一种提示块。 */
  const shifted = (): AlertAt[] | null => {
    const size = session.characters("nodeSize");
    const delta = size - before.size;
    const next: AlertAt[] = [];
    for (const a of known) {
      if (a.pos >= before.from && a.pos < before.to) return null;
      const pos = a.pos >= before.to ? a.pos + delta : a.pos;
      // 改动不在选区里（撤销、拖块、全部替换）时位置可能已在文末之后，nodeAt 会抛 RangeError
      if (pos < 0 || pos > size - 2) return null;
      const node = session.nodeAt(pos);
      if (node?.type !== "blockquote" || node.attrs?.alert !== a.alert) return null;
      next.push({ pos, alert: a.alert });
    }
    return next;
  };
  const remember = () => {
    const sel = selectionRange(session);
    before = { from: sel.from, to: sel.to, size: session.characters("nodeSize") };
  };
  const measure = () => {
    timer = undefined;
    fold.measure();
    if (moved && !stale) {
      const next = shifted();
      if (next) known = next;
      else stale = true;
    }
    if (stale) known = alertPositions(currentDoc(session) as Node);
    stale = false;
    moved = false;
    remember();
    alerts.set(known.flatMap((a) => {
      const rect = blockRect(session, a.pos);
      return rect ? [{ ...a, rect }] : [];
    }));
    const inTable = session.findParentNode("table") as Found | null;
    const tableRect = inTable ? blockRect(session, inTable.pos) : null;
    table.set(inTable && tableRect ? { pos: inTable.pos, rect: tableRect } : null);
    const found = session.findParentNode("codeBlock") as Found | null;
    const rect = found ? blockRect(session, found.pos) : null;
    if (!found || !rect) {
      if (languageOpen()) languageOpen.set(false);
      return code.set(null);
    }
    const language = typeof found.node.attrs?.language === "string" ? found.node.attrs.language : null;
    code.set({ pos: found.pos, end: found.pos + nodeSize(found.node), rect, language, text: textOf(found.node) });
  };
  /** 选区动了、排版变了：下一轮重量位置。 */
  const sync = () => {
    if (timer === undefined) timer = setTimeout(measure, 0);
  };
  /**
   * 滚过了：nsh 0.7.0 起长文档只挂视口附近的块，没挂上的块量不出位置（提示块标签就没了），滚到了才挂上，编辑器不为此报修订。
   * 停下来以后再量一次。编辑器不报滚动：滚轮由外层的 onWheel 报；拖滚动条、PageDown 这类没有滚轮的，靠滚到的那一片挂上后内容高跟着变（onContentSizeChange）来报
   * （2026-11-25 web host 实测：直接改 scrollTop 跳到远处，每次都报，标签都出来了）。挂上后量出的高恰好和估的一样时不报，标签要等下一次修订。
   */
  const scrolled = () => {
    if (scrollTimer !== undefined) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined;
      sync();
    }, SCROLL_SETTLE);
  };
  /** 文档改了：提示块的位置跟着挪。 */
  const docChanged = () => {
    fold.reset();
    moved = true;
    sync();
  };
  /** 停手后编辑页拿到的整篇文档：按它重找提示块（顺带补上按键时平移看不到的新提示块）。 */
  const alertsIn = (doc: Node) => {
    known = alertPositions(doc);
    stale = false;
    moved = false;
    remember();
    sync();
  };
  const setLanguage = (value: string | null) => {
    const target = code();
    if (!target || value === null) return;
    session.run(setNodeAttribute(target.pos, "language", value === PLAIN ? null : value));
    session.focus();
  };
  const flash = (state: "copied" | "selected") => {
    copied.set(state);
    if (flashTimer !== undefined) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => copied.set(null), COPIED_MS);
  };
  /**
   * 写剪贴板靠 nsh.json 的 `capabilities.clipboard`（2026-11-25 开了）；写不进去时（浏览器不让写）退一步：选中整块代码，让用户自己按复制键。
   */
  const copy = () => {
    const target = code();
    if (!target) return;
    writeClipboard(target.text).then(
      () => flash("copied"),
      (e: unknown) => {
        log.warn("copy code failed, selecting it instead", e);
        session.run(setTextSelection(target.pos + 1, target.pos + 1 + target.text.length));
        session.focus();
        flash("selected");
      },
    );
  };
  /** 打开光标所在代码块的语言列表；光标不在代码块里时什么也不做。 */
  const chooseLanguage = () => {
    if (code()) languageOpen.set(true);
  };
  // 节点视图变高变矮（展开 front matter、目录变长）后面的块会挪，但编辑器不报修订
  effect(() => {
    nodeViewsLaidOut();
    untracked(sync);
  });
  cleanup(() => {
    if (timer !== undefined) clearTimeout(timer);
    if (scrollTimer !== undefined) clearTimeout(scrollTimer);
    if (flashTimer !== undefined) clearTimeout(flashTimer);
  });
  const toggleFold: typeof fold.toggle = (pos, range) => {
    fold.toggle(pos, range);
    sync();
  };
  return { alerts, code, fold, toggleFold, table, copied, languageOpen, sync, scrolled, docChanged, alertsIn, setLanguage, copy, chooseLanguage };
}

export type BlockOverlaysState = ReturnType<typeof createBlockOverlays>;

function copyLabel(state: "copied" | "selected" | null): string {
  if (state === "copied") return t("已复制", "Copied");
  if (state === "selected") return t(`已选中，按 ${keymap.label(toKeymapName("Mod-c"))} 复制`, `Selected. Press ${keymap.label(toKeymapName("Mod-c"))} to copy`);
  return t("复制", "Copy");
}

/** 代码块右上角那一排的宽度：放得下语言、「已选中，按 ⌘C 复制」、全屏。按钮靠右排，空着的部分不接点击。 */
const TOOLS_WIDTH = 272;

const TOOL = "h-6 flex-row items-center rounded-(--radius-sm) px-2 hover:bg-hover active:bg-pressed";

function FoldTool(props: { folded: boolean; onPress: () => void }) {
  const label = () => props.folded ? t("展开代码块", "Expand code block") : t("折叠代码块", "Collapse code block");
  return (
    <View testID={props.folded ? "code-unfold" : "code-fold"} role="button" accessibilityLabel={label()} tooltip={tip(label())} onPress={props.onPress} class={`${TOOL} bg-popover`}>
      <Text class="text-[11px] text-muted-foreground">{props.folded ? t("展开", "Expand") : t("折叠", "Collapse")}</Text>
    </View>
  );
}

function CodeTools(props: { o: BlockOverlaysState; at: CodeAt }) {
  const value = () => props.at.language ?? PLAIN;
  const firstBreak = () => props.at.text.indexOf("\n");
  const items = () => {
    const language = value();
    const options = [{ value: PLAIN, title: t("纯文本", "Plain text") }, ...LANGUAGES];
    return options.some((option) => option.value === language) ? options : [...options, { value: language, title: language }];
  };
  return (
    <View
      testID="code-tools"
      style={{ left: props.at.rect.x + props.at.rect.width - TOOLS_WIDTH - 4, top: props.at.rect.y + 4, width: TOOLS_WIDTH, pointerEvents: "box-none" }}
      class="absolute flex-row items-center justify-end gap-1"
    >
      <If when={codeViewer(props.at.language)?.foldInline && firstBreak() >= 0}>
        <FoldTool folded={props.o.fold.isFolded(props.at.pos)} onPress={() => props.o.toggleFold(props.at.pos, { end: props.at.end, previewEnd: props.at.pos + 1 + firstBreak() })} />
      </If>
      <Select
        testID="code-language"
        accessibilityLabel={t("代码块的语言", "Code block language")}
        items={items()}
        value={value()}
        open={props.o.languageOpen()}
        onOpenChange={({ open }) => props.o.languageOpen.set(open)}
        onChange={({ value: v }) => props.o.setLanguage(v)}
        searchable
        searchPlaceholder={t("搜语言", "Search languages")}
        searchAccessibilityLabel={t("搜语言", "Search languages")}
        searchClass="mb-1 h-7 rounded-(--radius-sm) border border-input bg-background px-2 text-[13px] text-foreground"
        popupClass="w-[180px] rounded-(--radius) border border-border bg-popover p-1 shadow-md"
        listClass="max-h-[240px]"
        itemClass="h-7 justify-center rounded-(--radius-sm) px-2 text-[13px] text-popover-foreground focus:bg-hover selected:text-primary"
        trigger={
          <View class={`${TOOL} gap-1 bg-popover`} tooltip={tip(t("换代码块的语言（决定怎么上色）", "Change the language used for syntax highlighting"))}>
            <Text class="font-mono text-[11px] text-muted-foreground">{props.at.language ?? t("纯文本", "Plain text")}</Text>
            <Text class="text-[9px] text-muted-foreground">▾</Text>
          </View>
        }
      />
      <View testID="code-copy" role="button" accessibilityLabel={t("复制代码", "Copy code")} tooltip={tip(t("复制这个代码块的代码", "Copy this code block"))} onPress={props.o.copy} class={`${TOOL} bg-popover`}>
        <Text class="text-[11px] text-muted-foreground">{copyLabel(props.o.copied())}</Text>
      </View>
      <View
        testID="code-full-screen"
        role="button"
        accessibilityLabel={t("全屏查看代码", "View code in full screen")}
        tooltip={tip(t("全屏查看这个代码块", "View this code block in full screen"))}
        onPress={() => openFullView({ kind: "code", code: props.at.text, language: props.at.language })}
        class={`${TOOL} bg-popover`}
      >
        <Icon name="maximize" size={12} color="muted-foreground" />
      </View>
    </View>
  );
}

/** 放进 RichEditor 的 contentLayer：位置用正文内容框里的点。 */
export function BlockOverlays(props: { overlays: BlockOverlaysState }) {
  const o = props.overlays;
  return (
    <>
      <Each of={o.alerts()} key={(a) => `${a.pos}:${a.alert}`}>
        {(a) => (
          <Text
            testID="alert-label"
            style={{ left: a().rect.x + 19, top: a().rect.y + 6, pointerEvents: "none" }}
            class={`absolute text-[13px] font-semibold leading-[18px] ${ALERT_COLOR[a().alert]}`}
          >
            {ALERT_LABEL.get(a().alert)?.()}
          </Text>
        )}
      </Each>
      <Each of={o.fold.placed()} key={(a) => a.pos}>
        {(at) => (
          <If when={o.code()?.pos !== at().pos}>
            <View class="absolute flex-row justify-end" style={{ left: at().rect.x, top: at().rect.y + 4, width: at().rect.width - 4, pointerEvents: "box-none" }}>
              <FoldTool folded onPress={() => o.toggleFold(at().pos)} />
            </View>
          </If>
        )}
      </Each>
      <If when={o.code()}>{(at) => <CodeTools o={o} at={at()} />}</If>
    </>
  );
}
