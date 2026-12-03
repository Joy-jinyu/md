/** 独立窗口有自己的草稿和保存版本，不借用主窗口的编辑会话。 */
import type { EditorSelection } from "nsh/base";
import { log } from "../../log";
import { cleanup, signal, Storage, Text, View } from "nsh";
import { currentWindow, Window } from "nsh/desktop";
import { dirOf } from "../../doc/file-name";
import { joinEndings, splitEndings } from "../../doc/line-endings";
import { messageOf } from "../../doc/message";
import { type Phrase, phrase, t } from "../../i18n";
import { saveToDownloads } from "../../platform/macos/save";
import { backendTag, documentStore, noteWindowWrite } from "../../store/backend";
import { flush as flushMainDocument } from "../../store/document";
import type { ReadResult } from "../../store/document-store";
import { noteSaved } from "../../store/history";
import { scopedKey, STASH_PREFIX } from "../../store/kv";
import { currentDocId, noteMeta, noteTitle } from "../../store/library";
import { Button } from "../../ui/button";
import { Notice, ReadOnlyNotice } from "../../ui/notice";
import { type CommandContext, runCommand } from "./commands";
import { createFindState, FindBar } from "./FindBar";
import { once } from "./key-once";
import { createSourceFind, SourcePane } from "./SourcePane";
import { createUi } from "./ui-state";
import { registerWindowMenu } from "./window-menu";

const SAVE_DELAY = 800;

/** 菜单栏上这个窗口自己接的命令：查找一组，和「将副本存到下载文件夹」。其余文档命令只认主窗口的编辑页，这个窗口在前台时置灰。 */
const OWN_COMMANDS = new Set(["view.find", "view.replace", "view.findNext", "view.findPrevious", "file.saveAs"]);

const nothing = () => undefined;

const windows = new Set<{ id: string; flush: () => Promise<boolean>; durable: () => boolean; recheck: () => Promise<void> }>();

/** 把光标位置收进新文字的行列范围内：重新载入后行可能变少、变短。 */
function clampSelections(selections: EditorSelection[], text: string): EditorSelection[] {
  const lines = text.split(/\r?\n/);
  const clamp = (p: EditorSelection["head"]) => {
    const line = Math.min(p.line, lines.length - 1);
    return { line, column: Math.min(p.column, lines[line].length) };
  };
  return selections.map((s) => ({ anchor: clamp(s.anchor), head: clamp(s.head) }));
}

/** 已确认写盘或另存的草稿才允许应用退出。 */
export function canStashDocumentWindows(): boolean {
  return [...windows].every((session) => session.durable());
}

/** 退出整个应用时，也要等独立窗口写完或确认保住了草稿。 */
export async function flushDocumentWindows(): Promise<boolean> {
  return (await Promise.all([...windows].map((session) => session.flush()))).every(Boolean);
}

export async function openDocumentWindow(id: string): Promise<void> {
  const key = `document:${id}`;
  const window = Window.get(key);
  if (window) {
    // 已经在前台的窗口不会再报 focusChange，这里主动比对一次
    void [...windows].find((session) => session.id === id)?.recheck();
    return window.focus();
  }
  if (id === currentDocId() && !(await flushMainDocument()).ok) {
    throw new Error(t("请先处理这篇文档的保存问题，再在新窗口打开。", "Resolve this document’s save problem before opening it in a new window."));
  }
  const original = await documentStore.read(id);
  if (!original) throw new Error(t("这篇文档已经不在了。", "This document no longer exists."));
  Window.open(() => <DocumentWindow id={id} original={original} />, {
    id: key,
    title: id.slice(dirOf(id).length),
    closeOnPress: false,
    defaultSize: { width: 830, height: 680 },
    minSize: { width: 360, height: 260 },
    restoreBounds: true,
  });
}

function DocumentWindow(props: { id: string; original: ReadResult }) {
  const window = currentWindow();
  const find = createSourceFind();
  const ui = createUi();
  const findState = createFindState();
  const fileName = props.id.slice(dirOf(props.id).length);
  let endings = splitEndings(props.original.text);
  const backend = backendTag();
  // 主窗口的应急键独立保留。重启时 recoverUnsaved 会一起恢复这份草稿。
  const stashKey = scopedKey(`${STASH_PREFIX}window.`, backend, props.id);
  const status = signal<Phrase>(() => t("Markdown 源码", "Markdown source"));
  const copyNeeded = signal(false);
  const savedCopy = signal<string | null>(null);
  let latest = props.original.text;
  let stored = props.original.text;
  let version = props.original.version;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<boolean> | undefined;
  let stashedText: string | null = null;
  /** 编辑框显示的文字。载入别处的版本时换一个新对象，让编辑框整个重建：setValue 是一步可撤销的改动，载入后马上 Cmd+Z 会退回旧文字再自动存盘，盖掉别处的保存。 */
  const shown = signal<{ text: string; focus: boolean; selections: EditorSelection[] }>({ text: endings.text, focus: true, selections: [] });

  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const stash = async (): Promise<boolean> => {
    const text = latest;
    try {
      await Storage.setItem(stashKey, JSON.stringify({ id: props.id, base: version, text, backend }));
      stashedText = text;
      return text === latest;
    } catch (error) {
      log.warn("独立窗口草稿未能保留", error);
      return false;
    }
  };

  const clearStash = async () => {
    try {
      await Storage.removeItem(stashKey);
      stashedText = null;
    } catch (error) {
      log.warn("独立窗口草稿未能清除", error);
    }
  };

  const changedElsewhere = async () => {
    stopTimer();
    copyNeeded.set(true);
    status.set(() => t(
      "文件已被其他窗口或程序修改或移走。这里的改动还在，可以先存成副本。",
      "This file was changed or moved elsewhere. Your edits are still here. Save them as a copy.",
    ));
    await stash();
  };

  const save = async (): Promise<boolean> => {
    while (latest !== stored) {
      const text = latest;
      try {
        const result = await documentStore.write(props.id, text, version);
        if (!result.ok) {
          await changedElsewhere();
          return false;
        }
        const previous = stored;
        stored = text;
        version = result.meta.version;
        noteWindowWrite(props.id, version);
        noteMeta(result.meta);
        noteTitle(props.id, text);
        await noteSaved(props.id, previous, text).catch((error: unknown) => log.warn("独立窗口版本历史未能更新", error));
        await clearStash();
      } catch (error) {
        copyNeeded.set(true);
        status.set(() => t(`没能保存：${messageOf(error)}`, `Could not save: ${messageOf(error)}`));
        await stash();
        return false;
      }
    }
    copyNeeded.set(false);
    status.set(() => t("已保存", "Saved"));
    return true;
  };

  const flush = () => {
    stopTimer();
    if (inFlight) return inFlight;
    if (latest === stored) return Promise.resolve(true);
    inFlight = save().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  };

  const preserveBeforeQuit = async () => {
    if (await flush()) return true;
    if (savedCopy() === latest) {
      await clearStash();
      if (savedCopy() === latest) return true;
    }
    if (await stash()) return true;
    window.focus();
    return false;
  };
  /** 回到这个窗口时比对磁盘：别处存过、这里没改就静默载入，这里也改了就和保存冲突一样提示存副本。 */
  const recheck = async () => {
    if (inFlight || copyNeeded()) return;
    const before = version;
    let now: ReadResult | null;
    try {
      now = await documentStore.read(props.id);
    } catch (error) {
      log.warn("独立窗口没能比对外面的改动", error);
      return;
    }
    // 重建前记下焦点和光标，新的编辑框照原样接上（在下面的检查之前取，检查之后到 set 之间不能再 await）
    const selections = (await find.ref()?.selections()) ?? [];
    const focus = find.focused();
    // 读的期间这里又存过一版：读到的已经过时
    if (inFlight || copyNeeded() || version !== before || now?.version === version) return;
    if (!now || latest !== stored) return changedElsewhere();
    stopTimer();
    endings = splitEndings(now.text);
    latest = now.text;
    stored = now.text;
    version = now.version;
    shown.set({ text: endings.text, focus, selections: clampSelections(selections, endings.text) });
    status.set(() => t("已载入别处保存的最新内容", "Loaded the latest version saved elsewhere"));
  };

  const session = {
    id: props.id,
    recheck,
    flush: preserveBeforeQuit,
    durable: () => latest === stored || latest === stashedText || latest === savedCopy(),
  };
  windows.add(session);
  cleanup(() => {
    stopTimer();
    windows.delete(session);
  });

  const onClose = async () => {
    if (await flush() && latest === stored) window.close();
    else if (savedCopy() === latest) {
      await clearStash();
      window.close();
    }
  };
  window.on("closePress", () => void onClose());
  window.on("focusChange", ({ focused }) => {
    if (focused) void recheck();
    else if (latest !== stored) void flush();
  });

  const changed = (text: string) => {
    if (props.original.readOnly) return;
    latest = joinEndings(text, endings);
    stopTimer();
    if (latest === stored && !copyNeeded()) {
      if (!inFlight) status.set(() => t("已保存", "Saved"));
      return;
    }
    if (copyNeeded()) {
      timer = setTimeout(() => void stash(), SAVE_DELAY);
      return;
    }
    status.set(() => t("保存中…", "Saving…"));
    timer = setTimeout(() => void flush(), SAVE_DELAY);
  };
  const saveCopy = async () => {
    const text = latest;
    try {
      const path = await saveToDownloads(fileName, text);
      savedCopy.set(text);
      status.set(() => t(`副本已存到 ${path}`, `Copy saved to ${path}`));
    } catch (error) {
      status.set(() => t(`没能保存副本：${messageOf(error)}`, `Could not save a copy: ${messageOf(error)}`));
    }
  };

  const ctx: CommandContext = { ui, session: null, askLink: nothing, askAtom: nothing, readOnly: () => props.original.readOnly === true, toggleSource: null, find: () => find.engine };
  registerWindowMenu(window, {
    ctx,
    handles: (id) => OWN_COMMANDS.has(id),
    // 菜单和 keymap 可能同一下都报上来，和编辑页一样去重
    run: once((c) => (c.id === "file.saveAs" ? void saveCopy() : runCommand(c, ctx))),
  });
  const refocus = () => find.ref()?.focus();

  return (
    <View class="flex-1 bg-background">
      <FindBar ui={ui} state={findState} engine={() => find.engine} onClose={refocus} />
      <If when={props.original.readOnly}>
        <ReadOnlyNotice />
      </If>
      <Each of={[shown()]}>
        {(item) => (
          <SourcePane
            text={item().text}
            find={find}
            onChange={changed}
            readOnly={props.original.readOnly}
            autoFocus={item().focus}
            onReady={(ref) => item().selections.length > 0 && ref.setSelections(item().selections)}
          />
        )}
      </Each>
      <If when={copyNeeded()}>
        <Notice testID="document-window-save-problem" message={phrase(status())} tone={savedCopy() === latest ? "info" : "warn"} />
      </If>
      <View class="min-h-8 flex-row items-center gap-2 border-t border-border px-3">
        <Text class="flex-1 text-xs text-muted-foreground">{copyNeeded() ? t("Markdown 源码", "Markdown source") : phrase(status())}</Text>
        <If when={copyNeeded()}>
          <Button testID="document-window-save-copy" label={t("将副本存到下载文件夹", "Save Copy to Downloads")} onPress={() => void saveCopy()} />
        </If>
        <Button testID="document-window-save" label={t("保存", "Save")} onPress={() => void flush()} />
      </View>
    </View>
  );
}
