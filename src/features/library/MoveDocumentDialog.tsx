import { Scroll, signal, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { dirOf } from "../../doc/file-name";
import { t } from "../../i18n";
import type { DocMeta } from "../../store/document-store";
import { Button } from "../../ui/button";
import { EscapeCloses } from "../../ui/escape";
import { returnFocusToEditor } from "../editor/ui-state";
import { documentToMove, libraryFolders } from "./library-menu";
import { requestLibrary } from "./requests";

export function MoveDocumentDialog() {
  return <If when={documentToMove()}>{(doc) => <ChooseFolder doc={doc()} />}</If>;
}

function ChooseFolder(props: { doc: DocMeta }) {
  const selected = signal<string | null>(null);
  const currentFolder = () => dirOf(props.doc.id).slice(0, -1);
  const destinations = () => ["", ...[...libraryFolders()].sort((a, b) => a.localeCompare(b))];
  const title = () => t("移动到文件夹", "Move to Folder");
  const close = () => {
    documentToMove.set(null);
    returnFocusToEditor();
  };
  const submit = () => {
    const folder = selected();
    if (folder === null || !destinations().includes(folder)) return;
    requestLibrary({ kind: "move", id: props.doc.id, folder });
    close();
  };
  return (
    <Dialog testID="move-document" open animation="fade" accessibilityLabel={title()} closeOnEscape closeOnBackdropPress
      onOpenChange={({ open }) => !open && close()} backdropClass="bg-scrim" class="mx-auto mt-16 w-full max-w-[400px] px-4">
      <EscapeCloses onEscape={close} />
      <View class="gap-3 rounded-(--radius) border border-border bg-popover p-4">
        <Text class="text-sm font-medium text-strong">{title()}</Text>
        <Text class="text-xs leading-5 text-muted-foreground">{t("移动后，正文里的相对链接可能需要更新。", "You may need to update relative links after moving the document.")}</Text>
        <Scroll class="max-h-60">
          <View>
            <Each of={destinations()} key={(path) => path}>
              {(path) => {
                const name = () => path() || t("文库根目录", "Library root");
                const here = () => path() === currentFolder();
                return (
                  <View testID={path() ? `move-folder-path-${path()}` : "move-folder-root"} role="button"
                    accessibilityState={{ selected: selected() === path(), disabled: here() }}
                    accessibilityLabel={here() ? t(`${name()}（当前文件夹）`, `${name()} (current folder)`) : name()}
                    class="min-h-8 justify-center rounded-(--radius-sm) px-2 py-1 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
                    classList={{ "bg-pressed": selected() === path() }}
                    onPress={here() ? undefined : () => selected.set(path())}>
                    <Text class={here() ? "text-sm text-muted-foreground" : "text-sm text-foreground"}>
                      {here() ? t(`${name()}（当前文件夹）`, `${name()} (current folder)`) : name()}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>
        <View class="flex-row justify-end gap-1">
          <Button label={t("取消", "Cancel")} autoFocus onPress={close} />
          <Button testID="confirm-move-document" label={t("移动", "Move")} variant="primary" disabled={selected() === null} onPress={submit} />
        </View>
      </View>
    </Dialog>
  );
}
