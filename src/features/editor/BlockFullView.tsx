/** 代码块、Mermaid 图的全屏查看：只读，盖住窗口（四周留 16），右上角关闭或按 Esc。样子见 DESIGN.md「全屏查看」。 */
import { cleanup, Image, type JSX, Scroll, signal, Text, View, windowSize } from "nsh";
import { Dialog } from "nsh/base";
import { phrase, t } from "../../i18n";
import { Button } from "../../ui/button";
import { CopyButton } from "../../ui/copy-button";
import { EscapeCloses } from "../../ui/escape";
import { IconButton } from "../../ui/icon-button";
import { blockTokens, TOKEN_CLASS } from "./code-highlight";
import { codeViewer } from "./code-viewers";
import { diagramLabel, diagramShown } from "./mermaid";
import type { TokenKind } from "./syntax";
import { returnFocusToEditor } from "./ui-state";

export type FullViewTarget = { kind: "code"; code: string; language: string | null } | { kind: "diagram"; code: string };

const target = signal<FullViewTarget | null>(null);

/** 全屏打开一块（内容是按下按钮时的样子，之后正文再改也不跟着变）。 */
export const openFullView = (next: FullViewTarget) => target.set(next);

/** 弹窗离窗口四边的距离。 */
const MARGIN = 16;
/** 图四周留的白。 */
const PAD = 24;
/** 「适合窗口」时最多放大到原尺寸的几倍：两三个节点的小图铺满整个窗口，字会大得像标题。 */
const MAX_FIT_SCALE = 2;

interface Piece {
  text: string;
  kind: TokenKind | null;
}

/** 按语法高亮的分词切成一段段字；太长、色段太多时不上色（同编辑器里的代码块）。 */
function pieces(code: string, language: string | null): Piece[] {
  const tokens = blockTokens(code, language);
  if (tokens.length === 0) return [{ text: code, kind: null }];
  const out: Piece[] = [];
  let at = 0;
  for (const token of tokens) {
    if (token.from > at) out.push({ text: code.slice(at, token.from), kind: null });
    out.push({ text: code.slice(token.from, token.to), kind: token.kind });
    at = token.to;
  }
  if (at < code.length) out.push({ text: code.slice(at), kind: null });
  return out;
}

/** 弹窗的外壳：一行标题和按钮，下面是内容。 */
function Shell(props: { title: string; actions?: JSX.Element; close: () => void; children: JSX.Element }) {
  return (
    <View class="flex-1 overflow-hidden rounded-(--radius) border border-border bg-background">
      <View class="h-11 flex-row items-center gap-2 border-b border-border pl-4 pr-2">
        <Text style={{ numberOfLines: 1 }} class="min-w-0 flex-1 text-sm font-medium text-strong">
          {props.title}
        </Text>
        {props.actions}
        <IconButton testID="full-view-close" icon="close" label={t("关闭全屏", "Exit full screen")} compact onPress={props.close} />
      </View>
      {props.children}
    </View>
  );
}

function CodeFull(props: { code: string; language: string | null; close: () => void }) {
  const Viewer = codeViewer(props.language)?.render;
  return (
    <Shell
      title={t(`代码 · ${props.language ?? "纯文本"}`, `Code · ${props.language ?? "Plain text"}`)}
      actions={<CopyButton testID="full-view-copy" text={props.code} label={t("复制代码", "Copy code")} />}
      close={props.close}
    >
      {Viewer ? <Viewer code={props.code} /> : <CodeSource code={props.code} language={props.language} />}
    </Shell>
  );
}

function CodeSource(props: { code: string; language: string | null }) {
  const parts = pieces(props.code, props.language);
  return (
    <Scroll testID="full-view-code" class="flex-1">
      <Scroll horizontal>
        <Text class="select-text px-6 py-4 font-mono text-[14px] leading-[22px] text-foreground">
          {props.code === "" ? t("（空代码块）", "(Empty code block)") : parts.map((p) => <Text class={p.kind ? TOKEN_CLASS[p.kind] : undefined}>{p.text}</Text>)}
        </Text>
      </Scroll>
    </Scroll>
  );
}

/** 图还没画好、画不出、是空的时：状态一行，下面是源码。 */
function DiagramSource(props: { status: string; problem?: string; code: string }) {
  return (
    <Scroll class="flex-1">
      <View class="gap-1 px-6 py-4">
        <Text class="text-[11px] text-muted-foreground">{props.status}</Text>
        <If when={props.problem}>{(p) => <Text class="select-text text-[12px] leading-[18px] text-destructive">{p()}</Text>}</If>
        <Text class="select-text font-mono text-[14px] leading-[22px] text-muted-foreground">{props.code}</Text>
      </View>
    </Scroll>
  );
}

/** 画好的图：默认等比缩放到放得下（最多放大 `MAX_FIT_SCALE` 倍）；「原始大小」时按原尺寸，大了上下左右滚。 */
function DiagramFull(props: { code: string; close: () => void }) {
  const shown = diagramShown(() => props.code);
  const area = signal({ width: 0, height: 0 });
  const fit = signal(true);
  const ready = () => {
    const s = shown();
    return s.kind === "ready" ? s : null;
  };
  const fitted = (s: { width: number; height: number }) => {
    const a = area();
    const scale = Math.max(0.05, Math.min(MAX_FIT_SCALE, (a.width - PAD * 2) / s.width, (a.height - PAD * 2) / s.height));
    return { width: Math.round(s.width * scale), height: Math.round(s.height * scale) };
  };
  const body = (): JSX.Element => {
    const s = shown();
    if (s.kind === "ready") {
      const image = (size: { width: number; height: number }) => <Image testID="full-view-diagram" src={s.url} role="image" accessibilityLabel={diagramLabel(props.code)} style={size} />;
      if (fit()) return <View class="flex-1 items-center justify-center">{area().width > 0 ? image(fitted(s)) : null}</View>;
      return (
        <Scroll class="flex-1">
          <Scroll horizontal>
            <View style={{ padding: PAD }}>{image({ width: s.width, height: s.height })}</View>
          </Scroll>
        </Scroll>
      );
    }
    if (s.kind === "empty") return <DiagramSource status={t("空 Mermaid 图", "Empty Mermaid diagram")} code="" />;
    if (s.kind === "loading") return <DiagramSource status={t("Mermaid 图 · 正在渲染…", "Mermaid diagram · Rendering…")} code={props.code} />;
    return <DiagramSource status={t("Mermaid 图 · 没能渲染", "Mermaid diagram · Rendering failed")} problem={phrase(s.message)} code={props.code} />;
  };
  return (
    <Shell
      title={t("Mermaid 图", "Mermaid diagram")}
      actions={
        <If when={ready()}>
          <Button testID="full-view-fit" label={fit() ? t("原始大小", "Actual size") : t("适合窗口", "Fit to window")} onPress={() => fit.set(!fit())} />
        </If>
      }
      close={props.close}
    >
      <View class="flex-1" onLayout={(e) => area.set({ width: e.bounds.size.width, height: e.bounds.size.height })}>
        {body()}
      </View>
    </Shell>
  );
}

/** 编辑页挂一个：有块要全屏时弹出来。 */
export function BlockFullView() {
  // 编辑区换掉（切文档、转源码视图）时弹窗跟着卸掉，不清的话下一篇一挂上就又弹出上一篇的块
  cleanup(() => target.set(null));
  const close = () => {
    target.set(null);
    returnFocusToEditor();
  };
  return (
    <If when={target()}>
      {(tg) => {
        const shown = tg();
        const title = shown.kind === "code" ? t("全屏查看代码", "Code in full screen") : t("全屏查看图", "Diagram in full screen");
        return (
          <Dialog
            testID="full-view"
            open
            animation="fade"
            accessibilityLabel={title}
            closeOnEscape
            onOpenChange={({ open }) => !open && close()}
            backdropClass="bg-scrim"
            style={{ width: Math.max(0, windowSize().width - MARGIN * 2), height: Math.max(0, windowSize().height - MARGIN * 2), margin: MARGIN }}
          >
            <EscapeCloses onEscape={close} />
            {shown.kind === "code" ? <CodeFull code={shown.code} language={shown.language} close={close} /> : <DiagramFull code={shown.code} close={close} />}
          </Dialog>
        );
      }}
    </If>
  );
}
