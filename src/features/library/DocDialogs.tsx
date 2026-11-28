/** 文档面板的删除确认、新建文件夹和文件简介。放在编辑页最外层，切文档时不跟着侧栏重建。 */
import { type Phrase, phrase, t } from "../../i18n";
import { effect, keymap, signal, Text, untracked, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { messageOf } from "../../doc/message";
import { displayName } from "../../store/library";
import { Button } from "../../ui/button";
import { returnFocusToEditor } from "../editor/ui-state";
import { addFolder, fileInfo, folderToTrash, newFolderParent } from "./library-menu";
import { panel, timeLabel } from "./panel-state";
import { requestLibrary } from "./requests";

const FIELD = "h-8 rounded-(--radius-sm) border border-input bg-background px-2 text-[13px] text-foreground placeholder:text-faint focus:border-primary";

/**
 * 对话框开着时 Esc 关掉它：焦点在输入框里时，第一下 Esc 只让输入框失焦、对话框不关（2026-11-25 web host 实测），
 * 走应用级 keymap 一下就关。同 FindBar、设置对话框的 EscapeCloses。
 */
function EscapeCloses(props: { onEscape: () => void }) {
  keymap.bind("escape", props.onEscape, { when: "always" });
  return null;
}

function DeleteDialog() {
  const close = () => {
    panel.deleting.set(null);
    returnFocusToEditor();
  };
  return (
    <Dialog
      testID="delete-confirm"
      open={panel.deleting() !== null}
      animation="fade"
      accessibilityLabel={t("删除文档", "Delete document")}
      closeOnEscape
      closeOnBackdropPress
      onOpenChange={({ open }) => !open && close()}
      backdropClass="bg-scrim"
      class="mx-auto mt-32 w-full max-w-[400px] px-4"
    >
      <If when={panel.deleting()}>
        {(doc) => (
          <View class="gap-3 rounded-(--radius) border border-border bg-popover p-4">
            <Text class="text-sm font-medium text-strong">{t(`删除「${displayName(doc()) || "未命名"}」？`, `Delete “${displayName(doc()) || "Untitled"}”?`)}</Text>
            <Text class="select-text text-xs leading-5 text-muted-foreground">{t("这篇文档和它的版本历史都会从这台设备上删掉，找不回来。要留一份的话，先打开它存一份副本。", "This permanently deletes the document and its version history from this device. Open it and save a copy first if you want to keep one.")}</Text>
            <View class="flex-row justify-end gap-1">
              {/* 焦点给「取消」不给「删除这篇」：删了找不回来，回车、空格不该直接删 */}
              <Button testID="delete-cancel" label={t("取消", "Cancel")} autoFocus onPress={close} />
              <Button
                testID="delete-now"
                label={t("删除这篇", "Delete document")}
                variant="danger"
                onPress={() => {
                  requestLibrary({ kind: "remove", id: doc().id });
                  panel.expanded.set(null);
                  close();
                }}
              />
            </View>
          </View>
        )}
      </If>
    </Dialog>
  );
}

function TrashFolderDialog() {
  const close = () => {
    folderToTrash.set(null);
    returnFocusToEditor();
  };
  return (
    <Dialog testID="folder-delete-confirm" open={folderToTrash() !== null} animation="fade"
      accessibilityLabel={t("删除文件夹", "Delete folder")} closeOnEscape closeOnBackdropPress
      onOpenChange={({ open }) => !open && close()} backdropClass="bg-scrim" class="mx-auto mt-32 w-full max-w-[400px] px-4">
      <If when={folderToTrash()}>
        {(folder) => {
          const name = () => folder().slice(folder().lastIndexOf("/") + 1);
          return (
            <View class="gap-3 rounded-(--radius) border border-border bg-popover p-4">
              <Text class="text-sm font-medium text-strong">{t(`删除「${name()}」？`, `Delete “${name()}”?`)}</Text>
              <Text class="text-xs leading-5 text-muted-foreground">{t("此文件夹及其所有内容将移到废纸篓。", "This folder and all its contents will be moved to the Trash.")}</Text>
              <View class="flex-row justify-end gap-1">
                <Button testID="folder-delete-cancel" label={t("取消", "Cancel")} autoFocus onPress={close} />
                <Button testID="folder-delete-now" label={t("移到废纸篓", "Move to Trash")} variant="primary" onPress={() => {
                  requestLibrary({ kind: "trashFolder", folder: folder() });
                  close();
                }} />
              </View>
            </View>
          );
        }}
      </If>
    </Dialog>
  );
}

function CreateFolderDialog(props: { parent: string }) {
  const draft = signal("");
  const problem = signal("");
  const saving = signal(false);
  const close = () => {
    if (saving()) return;
    newFolderParent.set(null);
    returnFocusToEditor();
  };
  const submit = async () => {
    if (saving()) return;
    saving.set(true);
    try {
      await addFolder(props.parent, draft());
      saving.set(false);
      close();
    } catch (error) {
      problem.set(messageOf(error));
    } finally {
      saving.set(false);
    }
  };
  const title = () => t("新建文件夹", "New Folder");
  return (
    <Dialog testID="new-folder" open animation="fade" accessibilityLabel={title()} closeOnEscape onOpenChange={({ open }) => !open && close()} backdropClass="bg-scrim" class="mx-auto mt-32 w-full max-w-[400px] px-4">
      <EscapeCloses onEscape={close} />
      <View class="gap-3 rounded-(--radius) border border-border bg-popover p-4">
        <Text class="text-sm font-medium text-strong">{title()}</Text>
        <Input testID="folder-name" accessibilityLabel={t("文件夹名称", "Folder name")} class={FIELD} autoFocus value={draft()} onChange={({ value }) => draft.set(value)} onSubmit={() => void submit()} submitBehavior="submit" />
        <If when={problem()}><Text class="text-xs text-destructive">{problem()}</Text></If>
        <View class="flex-row justify-end gap-1">
          <Button label={t("取消", "Cancel")} onPress={close} />
          <Button testID="create-folder-confirm" label={t("创建", "Create")} variant="primary" onPress={() => void submit()} />
        </View>
      </View>
    </Dialog>
  );
}

function FileInfoDialog() {
  const close = () => {
    fileInfo.set(null);
    returnFocusToEditor();
  };
  return (
    <Dialog testID="file-info" open={fileInfo() !== null} animation="fade" accessibilityLabel={t("文件简介", "File Info")} closeOnEscape closeOnBackdropPress onOpenChange={({ open }) => !open && close()} backdropClass="bg-scrim" class="mx-auto mt-32 w-full max-w-[480px] px-4">
      <If when={fileInfo()}>
        {(info) => (
          <View class="gap-3 rounded-(--radius) border border-border bg-popover p-4">
            <Text class="text-sm font-medium text-strong">{info().name}</Text>
            <Text class="select-text text-xs text-muted-foreground">{info().path}</Text>
            <Text class="text-xs text-foreground">{t(`大小：${info().size} 字节`, `Size: ${info().size} bytes`)}</Text>
            <Text class="text-xs text-foreground">{t(`修改时间：${timeLabel(info().updatedAt)}`, `Modified: ${timeLabel(info().updatedAt)}`)}</Text>
            <View class="flex-row justify-end"><Button testID="close-file-info" label={t("关闭", "Close")} autoFocus onPress={close} /></View>
          </View>
        )}
      </If>
    </Dialog>
  );
}

export function DocDialogs() {
  return (
    <>
      <DeleteDialog />
      <TrashFolderDialog />
      <If when={newFolderParent() !== null}>
        <CreateFolderDialog parent={newFolderParent() ?? ""} />
      </If>
      <FileInfoDialog />
    </>
  );
}
