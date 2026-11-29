/** 公式、Mermaid、front matter、透传块（HTML 块、定义行）的源码编辑框：插入新的，或改已有的。 */
import { signal, Text, untracked, View } from "nsh";
import { deleteRange, Input, insertContent, type RichEditorSession, setNodeAttribute } from "nsh/base";
import { t } from "../../i18n";
import { Button } from "../../ui/button";
import { BubbleBox, fitWidth } from "./bubble-box";
import type { AtomKind } from "./commands";
import { EscapeCloses } from "../../ui/escape";
import { footnoteLabel } from "./doc-index";
import { MATH_FENCE_LINE } from "./node-views";

/** `dropWhenEmpty`：改成空的就删掉这一块（空的 front matter、空的透传块写出来只剩分隔符或空行）。 */
const KINDS: Record<AtomKind, { title: string; attr: string; placeholder: string; multiline: boolean; dropWhenEmpty?: boolean }> = {
  mathBlock: { get title() { return t("公式块（LaTeX）", "Math Block (LaTeX)"); }, attr: "tex", placeholder: "E = mc^2", multiline: true },
  mathInline: { get title() { return t("行内公式（LaTeX）", "Inline Math (LaTeX)"); }, attr: "tex", placeholder: "a^2 + b^2", multiline: false },
  diagram: { get title() { return t("Mermaid 图", "Mermaid Diagram"); }, attr: "code", placeholder: "graph TD\n  A --> B", multiline: true },
  frontmatter: { get title() { return t("Front matter（YAML）", "Front Matter (YAML)"); }, attr: "yaml", get placeholder() { return t("title: 标题", "title: Title"); }, multiline: true, dropWhenEmpty: true },
  rawBlock: { get title() { return t("原文（HTML 块、定义行）", "Raw Source (HTML Blocks, Definitions)"); }, attr: "src", placeholder: "<div>…</div>", multiline: true, dropWhenEmpty: true },
};

export const isAtomKind = (type: string): type is AtomKind => type in KINDS;

/** front matter 里单独一行 `---` / `...` 会在保存时提前收尾，后面的 YAML 成了正文。 */
const YAML_END_LINE = /^(?:---|\.\.\.)[ \t]*$/m;

/** 源码不能原样写回 Markdown 的原因（会把文档切开）；能写回时是 null。 */
function rejectReason(kind: AtomKind, source: string): string | null {
  if (kind === "frontmatter" && YAML_END_LINE.test(source)) return t("Front matter 里不能有单独一行的 --- 或 ...（保存时会被当成结尾，后面的内容变成正文）", "Front matter cannot contain a standalone --- or ... line. Saving would end the front matter there and turn the remaining lines into document text.");
  if (kind === "mathBlock" && MATH_FENCE_LINE.test(source)) return t("公式里不能有以 $$ 开头的行（保存时会被当成公式的结尾）", "Math cannot contain a line starting with $$. Saving would end the math block there.");
  return null;
}

/** 取出节点里的源码。 */
export function atomSource(kind: AtomKind, attrs: Record<string, unknown> | undefined): string {
  const value = attrs?.[KINDS[kind].attr];
  return typeof value === "string" ? value : "";
}

export function createAtomPrompt(session: RichEditorSession) {
  /** `pos` 是要改的节点的位置；null 表示在光标处插入新的。 */
  const target = signal<{ kind: AtomKind; pos: number | null } | null>(null);
  const draft = signal("");
  /** 应用时被拒的原因，改了源码就清掉。 */
  const error = signal<string | null>(null);
  let openedAt = 0;
  let openedWith = "";
  const open = (kind: AtomKind, pos: number | null, source: string) => {
    openedWith = source;
    draft.set(source);
    error.set(null);
    openedAt = session.revision;
    target.set({ kind, pos });
  };
  const close = () => {
    target.set(null);
    setTimeout(() => session.focus(), 0);
  };
  /** 新插入时源码为空就不插；改已有的可以改成空（front matter、透传块改成空就删掉）。 */
  const apply = () => {
    const t = target();
    if (!t) return;
    const { attr, dropWhenEmpty } = KINDS[t.kind];
    const reason = rejectReason(t.kind, draft());
    if (reason) return error.set(reason);
    const empty = draft().trim() === "";
    // 没改、也不是空的就不写回：预填的源码可能和节点里的不完全一样（比如多一个行尾空格），原样应用不该改动节点
    if (t.pos !== null && !empty && draft() === openedWith) return close();
    if (t.pos !== null && empty && dropWhenEmpty) session.run(deleteRange({ from: t.pos, to: t.pos + 1 }));
    else if (t.pos !== null) session.run(setNodeAttribute(t.pos, attr, draft()));
    else if (!empty) session.run(insertContent({ type: t.kind, attrs: { [attr]: draft() } }));
    close();
  };
  return {
    target,
    draft,
    error,
    /** 改源码：清掉上次被拒的原因。 */
    edited: (value: string) => {
      draft.set(value);
      if (error()) error.set(null);
    },
    isOpen: () => target() !== null,
    /** 打开那一刻编辑器的修订号：之后文档再变，编辑框记的位置就可能不对了。 */
    openedAt: () => openedAt,
    insert: (kind: AtomKind) => open(kind, null, ""),
    edit: (kind: AtomKind, pos: number, source: string) => open(kind, pos, source),
    close,
    apply,
  };
}

export type AtomPromptState = ReturnType<typeof createAtomPrompt>;

/** 编辑框的宽度（DESIGN.md「公式 / Mermaid 的编辑框」）；窄窗口里收窄到放得下。 */
const PROMPT_WIDTH = 360;

/** 编辑框的标题：透传块里的脚注定义写「脚注」，不写技术名。 */
function promptTitle(kind: AtomKind, source: string): string {
  if (kind === "rawBlock" && footnoteLabel(source) !== null) return t("脚注", "Footnote");
  return KINDS[kind].title;
}

/** 插入新的时左边对齐光标；改已有的块时按块的中点放，块在正文列里，编辑框也就在正文列里。 */
export function AtomPrompt(props: { prompt: AtomPromptState; kind: AtomKind; session: RichEditorSession }) {
  const p = props.prompt;
  const spec = KINDS[props.kind];
  // 不跟着输入重算：删掉 `[^x]:` 的过程中标题不来回跳
  const title = promptTitle(props.kind, untracked(p.draft));
  return (
    <BubbleBox width={fitWidth(PROMPT_WIDTH)} caret={p.target()?.pos === null ? props.session : undefined}>
      <View testID="atom-prompt" style={{ width: fitWidth(PROMPT_WIDTH) }} class="gap-2 rounded-(--radius) border border-border bg-popover p-2">
        <EscapeCloses onEscape={p.close} />
        <Text class="text-[11px] text-muted-foreground">{title}</Text>
        <Input
          ref={(node: { focus(): void }) => node.focus()}
          value={p.draft()}
          onChange={({ value }) => p.edited(value)}
          onSubmit={p.apply}
          multiline={spec.multiline}
          submitBehavior={spec.multiline ? "newline" : "submit"}
          placeholder={spec.placeholder}
          accessibilityLabel={title}
          autoCapitalize="none"
          autoCorrect={false}
          class="rounded-(--radius-sm) border border-input bg-background px-2 py-1 font-mono text-[13px] leading-5 text-foreground placeholder:text-faint focus:border-primary"
          classList={{ "h-[160px]": spec.multiline, "h-7": !spec.multiline }}
        />
        <If when={p.error()}>
          {(message) => (
            <Text testID="atom-error" role="alert" class="select-text text-[12px] leading-[18px] text-destructive">
              {message()}
            </Text>
          )}
        </If>
        <View class="flex-row justify-end gap-1">
          <Button label={t("取消", "Cancel")} onPress={p.close} />
          <Button label={t("应用", "Apply")} variant="primary" onPress={p.apply} />
        </View>
      </View>
    </BubbleBox>
  );
}
