import { signal, Text, View } from "nsh";
import { Editor, Input, type EditorRef, type EditorSearchResult } from "nsh/base";
import { t } from "../../i18n";
import { Button } from "../../ui/button";
import type { CodeViewer } from "./code-viewers";
import { jsonViewSource } from "./json-view-source";

function JsonCodeViewer(props: { code: string }) {
  const source = jsonViewSource(props.code);
  const query = signal("");
  const result = signal<EditorSearchResult>({ count: 0 });
  let editor: EditorRef | undefined;
  const next = () => editor?.run("findNext");
  const count = () => {
    const { count, current } = result();
    if (!count) return t("无匹配项", "No matches");
    return current == null ? t(`${count} 项匹配`, count === 1 ? "1 match" : `${count} matches`) : `${current + 1} / ${count}`;
  };

  return (
    <View class="flex-1">
      <View class="flex-row flex-wrap items-center gap-1 border-b border-border bg-card px-4 py-2">
        <Input
          testID="json-view-search"
          accessibilityLabel={t("搜索 JSON", "Search JSON")}
          placeholder={t("搜索 JSON", "Search JSON")}
          class="h-7 min-w-0 flex-1 rounded-(--radius-sm) border border-input bg-background px-2 text-sm text-foreground"
          value={query()}
          onChange={({ value }) => query.set(value)}
          onSubmit={next}
          submitBehavior="submit"
          autoCorrect={false}
          autoCapitalize="none"
        />
        <Button label={t("上一个", "Previous")} accessibilityLabel={t("上一个 JSON 匹配项", "Previous JSON match")} disabled={!query() || !result().count} onPress={() => editor?.run("findPrevious")} />
        <Button label={t("下一个", "Next")} accessibilityLabel={t("下一个 JSON 匹配项", "Next JSON match")} disabled={!query() || !result().count} onPress={next} />
        <If when={source.folds.length > 0}>
          <Button label={t("全部折叠", "Fold all")} onPress={() => editor?.run("foldAll")} />
          <Button label={t("全部展开", "Unfold all")} onPress={() => editor?.run("unfoldAll")} />
        </If>
        <If when={query()}>
          <Text testID="json-view-count" class="px-2 text-xs text-muted-foreground">{count()}</Text>
        </If>
      </View>
      <If when={!source.valid}>
        <Text class="px-4 py-2 text-xs text-muted-foreground">{t("JSON 格式无效，正在显示原文。", "Invalid JSON. Showing the original text.")}</Text>
      </If>
      <Editor
        testID="json-view-editor"
        accessibilityLabel={t("只读 JSON", "Read-only JSON")}
        ref={(ref: EditorRef) => { editor = ref; }}
        class="flex-1"
        value={source.text}
        language="json"
        readOnly
        folding={source.folds.length > 0}
        foldRanges={source.folds}
        scrollBeyondLastLine={false}
        search={query() ? { query: query() } : null}
        onSearchChange={({ result: match }) => result.set(match)}
      />
    </View>
  );
}

export const jsonCodeViewer: CodeViewer = {
  foldInline: true,
  render: JsonCodeViewer,
};
