import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { t } from "../../i18n";
import { Button } from "../../ui/button";
import { EscapeCloses } from "../../ui/escape";
import { openAiProviderSettings } from "../settings/open";
import { AI_ACTIONS, type AiAction, aiEditLabel, exampleResult, exampleSource } from "./actions";
import { openAiGuide } from "./guide-state";
import { AiProviderError, generateAiEdit, readAiProvider } from "./provider";
import { type AiSelection, replaceAiSelection } from "./selection";

type Provider = Awaited<ReturnType<typeof readAiProvider>>;

function Preview(props: { title: string; text: string; testID: string }) {
  return (
    <View class="gap-1">
      <Text class="text-xs font-medium text-muted-foreground">{props.title}</Text>
      <View class="rounded-(--radius-sm) border border-border bg-background px-3 py-2">
        <Text testID={props.testID} class="select-text text-sm leading-5 text-foreground">{props.text}</Text>
      </View>
    </View>
  );
}

export function AiEditDialog(props: {
  pick: AiAction | null;
  selection: AiSelection | null;
  invalidSelection: boolean;
  current: () => Promise<boolean>;
  apply: (markdown: string) => void;
  close: () => void;
}) {
  const provider = signal<Provider | undefined>(undefined);
  const action = signal<AiAction>(props.pick ?? "polish");
  const demo = signal(false);
  const applied = signal(false);
  const suggestion = signal<{ text: string; markdown: string } | null>(null);
  const error = signal("");
  const working = signal(false);
  const applying = signal(false);
  let request: AbortController | undefined;
  let live = true;
  cleanup(() => {
    live = false;
    request?.abort();
  });

  void readAiProvider().then(
    (summary) => live && provider.set(summary),
    () => live && provider.set(null),
  );

  const choose = (id: AiAction) => {
    action.set(id);
    suggestion.set(null);
    error.set("");
  };
  const tryExample = () => {
    demo.set(true);
    choose("tasks");
  };
  const stale = () => error.set(t("原文已变动。请关闭预览，重新选择文字。", "The source changed. Close the preview and select the text again."));

  const generate = async () => {
    suggestion.set(null);
    error.set("");
    if (demo()) {
      suggestion.set({ text: exampleResult(), markdown: "" });
      return;
    }
    const selection = props.selection;
    const service = provider();
    const selectedAction = AI_ACTIONS.find(({ id }) => id === action());
    if (!selection || !service || !selectedAction || working()) return;
    const active = new AbortController();
    request = active;
    working.set(true);
    try {
      if (!await props.current()) return live && stale();
      if (!live) return;
      const answer = await generateAiEdit(selection.text, selectedAction.instruction, active.signal, service);
      if (!live) return;
      if (!await props.current()) return live && stale();
      if (!live) return;
      const markdown = replaceAiSelection(selection, answer, selectedAction.id === "tasks");
      if (!markdown) {
        error.set(t("建议稿的格式不适合替换这段文字。请重新生成。", "The suggestion cannot safely replace this text. Try generating again."));
        return;
      }
      suggestion.set({ text: answer.trim(), markdown });
    } catch (problem) {
      if (live) error.set(problem instanceof AiProviderError ? problem.message : t("生成失败。请检查网络和模型服务商设置后重试。", "Generation failed. Check your connection and model provider settings, then try again."));
    } finally {
      if (live) working.set(false);
    }
  };

  const apply = async () => {
    const result = suggestion();
    if (!result || applying()) return;
    if (demo()) {
      applied.set(true);
      return;
    }
    applying.set(true);
    try {
      if (!await props.current()) {
        if (live) {
          suggestion.set(null);
          stale();
        }
        return;
      }
      if (!live) return;
      props.apply(result.markdown);
      props.close();
    } catch {
      if (live) error.set(t("没能核对原文。请重试。", "Could not check the source. Try again."));
    } finally {
      if (live) applying.set(false);
    }
  };

  const openSettings = () => {
    props.close();
    openAiProviderSettings();
  };
  const openGuide = () => {
    props.close();
    openAiGuide();
  };
  const source = () => demo() ? exampleSource() : props.selection?.text;
  const canGenerate = () => demo() || !!provider() && !!props.selection && (action() !== "tasks" || props.selection.whole);

  return (
    <Dialog testID="ai-edit" accessibilityLabel={aiEditLabel()} open animation="fade" closeOnEscape closeOnBackdropPress
      onOpenChange={({ open }) => !open && props.close()} backdropClass="bg-scrim"
      class="mx-auto mt-8 w-full max-w-[620px] px-4">
      <EscapeCloses onEscape={props.close} />
      <View class="overflow-hidden rounded-(--radius) border border-border bg-popover">
        <View class="flex-row items-center justify-between border-b border-border px-4 py-2">
          <Text class="text-sm font-medium text-strong">{aiEditLabel()}</Text>
          <Button label={t("AI 编辑指南", "AI Editing Guide")} onPress={openGuide} />
        </View>
        <Scroll class="max-h-[360px]">
          <View class="gap-3 p-4">
            <If when={!demo()}>
              <Text class="text-xs leading-5 text-muted-foreground">
                {props.invalidSelection
                  ? t("请选择不超过 12,000 字符的普通段落文字。", "Select up to 12,000 characters of plain paragraph text.")
                  : props.selection ? t("选一项操作，然后生成预览。", "Choose an action, then generate a preview.")
                    : t("先选中要处理的文字，或试用内置会议笔记。", "Select text in your document or try the built-in meeting note.")}
              </Text>
              <View class="flex-row">
                <Button label={t("试用示例", "Try an Example")} variant="outline" disabled={working() || applying()} onPress={tryExample} />
              </View>
            </If>
            <If when={demo()}>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("提取待办 · 离线示例。改动只发生在这份示例里。", "Extract Tasks · Offline example. Changes apply only to this sample.")}
              </Text>
            </If>
            <If when={!demo() && !provider()}>
              <Text class="text-xs leading-5 text-muted-foreground">{provider() === undefined
                ? t("正在读取模型设置…", "Loading model settings…")
                : t("还没有配置模型服务商。", "A model provider hasn’t been configured.")}</Text>
              <If when={provider() === null}>
                <View class="flex-row"><Button label={t("打开 AI 设置", "Open AI Settings")} variant="outline" onPress={openSettings} /></View>
              </If>
            </If>
            <If when={!demo() && !!props.selection}>
              <View class="flex-row flex-wrap gap-1">
                <Each of={AI_ACTIONS} key={(entry) => entry.id}>
                  {(entry) => <Button label={entry().label()} variant="outline" active={action() === entry().id} disabled={working() || applying()} onPress={() => choose(entry().id)} />}
                </Each>
              </View>
              <If when={action() === "tasks" && !props.selection?.whole}>
                <Text class="text-xs text-muted-foreground">{t("提取待办需要选中完整段落。", "Select whole paragraphs to extract tasks.")}</Text>
              </If>
              <If when={provider()}>{(service) => (
                <Text testID="ai-send-scope" class="select-text text-xs leading-5 text-muted-foreground">
                  {t(`模型服务 ${service().name} · ${service().model} · ${service().baseUrl}。生成时发送下方选区和所选操作指令。`,
                    `${service().name} · ${service().model} · ${service().baseUrl}. Generation sends the selection shown below and the selected editing instruction.`)}
                </Text>
              )}</If>
            </If>
            <If when={source()}>{(text) => (
              <Preview testID="ai-original" title={applied() ? t("示例改动已应用", "Sample change applied") : t("原文", "Original")} text={applied() ? exampleResult() : text()} />
            )}</If>
            <If when={applied() ? null : suggestion()}>{(result) => <Preview testID="ai-suggestion" title={t("建议稿", "Suggestion")} text={result().text} />}</If>
            <If when={error()}><Text role="alert" class="text-xs leading-5 text-destructive">{error()}</Text></If>
          </View>
        </Scroll>
        <View class="flex-row flex-wrap justify-end gap-1 border-t border-border px-4 py-2">
          <Button label={t("关闭", "Close")} autoFocus onPress={props.close} />
          <If when={applied()}>
            <Button label={t("撤销示例改动", "Undo Sample Change")} variant="primary" onPress={() => {
              applied.set(false);
              suggestion.set(null);
            }} />
          </If>
          <If when={!applied() && (source() || working())}>
            <Button
              label={working() ? t("正在生成…", "Generating…") : suggestion() ? t("重新生成", "Regenerate") : t("生成预览", "Generate Preview")}
              variant={suggestion() ? "ghost" : "primary"} disabled={working() || applying() || !canGenerate()} onPress={() => void generate()}
            />
            <If when={suggestion()}>
              <Button label={demo() ? t("应用到示例", "Apply to Sample") : t("替换选区", "Replace Selection")} variant="primary" disabled={applying()} onPress={() => void apply()} />
            </If>
          </If>
        </View>
      </View>
    </Dialog>
  );
}
