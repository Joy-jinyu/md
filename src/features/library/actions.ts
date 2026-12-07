/**
 * 接文档库的请求（打开、新建、导入、删除、恢复旧版本、处理在别处删掉的这篇）。换一篇之前先把当前这篇写完；写不进去就不换，说明原因。
 * `show(id, find)` 由编辑页给：读出那一篇、重建编辑器；读不到（已经不在了）返回 false。
 */
import { log } from "../../log";
import { type Phrase, t } from "../../i18n";
import { dirOf } from "../../doc/file-name";
import { messageOf } from "../../doc/message";
import { locateOpenedFile } from "../../platform";
import { closeDocument, discardDocument, flush, holdDocument, latestDocument, replaceDocument, type SaveResult, STALE } from "../../store/document";
import { addSnapshot } from "../../store/history";
import { allDocs, createDocument, currentDocId, displayName, mostRecent, moveDocument, openDocName, readDocument, refreshLibrary, removeDocument } from "../../store/library";
import { problemText } from "./external";
import { expandFolderPath, refreshLibraryFolders, trashLibraryFolder } from "./library-menu";
import { clearWarning, say } from "./receipt";
import type { LibraryRequest } from "./requests";
import { historyOpen, pendingFind } from "./requests";

type Show = (id: string, find?: string) => Promise<boolean>;

function whyNotSaved(result: Extract<SaveResult, { ok: false }>, what: string): string {
  if (result.error.deleted) return t(`这篇已经在别处删除了，先在上面选「存成新文档」或「放弃这篇」，再${what}。`, `This document was deleted elsewhere. Choose “Save as new document” or “Discard document” above before you ${what}.`);
  if (result.error.conflict) return t(`这篇在别处改过、和这里的修改冲突，先在上面选保留哪一边，再${what}。`, `This document was edited elsewhere and conflicts with your changes. Choose which version to keep above before you ${what}.`);
  if (result.error.quota) return t(`本机存储已满，这篇最近的修改没存上，先不${what}。删掉不用的文档腾出空间后再试。`, `Storage is full, so recent changes could not be saved. Free up space and try to ${what} again.`);
  return t(`这篇没能保存（${result.error.detail}），先不${what}。`, `Could not save this document (${result.error.detail}). Could not ${what}.`);
}

/** 这篇现在的名字，留到回执显示时再按语言取：先记下文档，删掉以后回执里还是它的名字。 */
const nameOf = (id: string) => {
  const doc = allDocs().find((d) => d.id === id);
  return () => (doc ? displayName(doc) || t("未命名", "Untitled") : t("这篇文档", "this document"));
};

/** 要开的那篇不在了：重读列表，开最近改过的一篇（一篇都没有就新建一篇空的）。 */
export async function openFallback(show: Show): Promise<boolean> {
  const next = mostRecent(await refreshLibrary()) ?? (await createDocument(""));
  return show(next.id);
}

export function createLibraryActions(show: Show) {
  /** 关掉当前这篇；关不掉时说明原因，返回 false。 */
  const leave = async (what: () => string): Promise<boolean> => {
    const result = await closeDocument();
    if (!result.ok) say(() => whyNotSaved(result, what()), "warn");
    return result.ok;
  };
  /** 打开 `id`；不在了就回到 `back` 那篇（回不去就开最近的）。 */
  const go = async (id: string, back: string | null, find?: string) => {
    if (await show(id, find)) return;
    await refreshLibrary();
    say(() => t("这篇文档已经不在了（可能在别的标签页里删掉了）。", "This document is no longer available. It may have been deleted in another tab."), "warn");
    if (!back || !(await show(back))) await openFallback(show);
  };

  const open = async (id: string, find?: string) => {
    clearWarning();
    const problem = allDocs().find((d) => d.id === id)?.problem;
    const name = nameOf(id);
    if (problem) return say(() => t(`「${name()}」${problemText(problem)}。`, `${name()}: ${problemText(problem)}.`), "warn");
    const from = currentDocId();
    if (id === from) {
      if (find) pendingFind.set({ id, query: find });
      return;
    }
    if (await leave(() => t("切换", "switch documents"))) await go(id, from, find);
  };

  const history = async (id: string) => {
    await open(id);
    if (currentDocId() === id) historyOpen.set(true);
  };

  /** 新建（`text` 为空）或导入：先关当前这篇，再建；建不成就回到当前这篇。`note` 换掉导入成功后的那句回执。 */
  const create = async (text: string, name?: string, note?: Phrase, folder?: string) => {
    clearWarning();
    const from = currentDocId();
    if (!(await leave(() => (name ? t("打开文件", "open the file") : t("新建", "create a document"))))) return;
    try {
      const meta = await createDocument(text, name, folder);
      await go(meta.id, from);
      if (name) say(note ?? (() => t(`已打开「${name}」，存成了文档库里的一篇新文档。`, `Opened “${name}” as a new document in the library.`)), "info");
    } catch (e) {
      log.error("create document failed", e);
      say(() => t(`没能${name ? `打开「${name}」` : "新建文档"}：${messageOf(e)}`, `${name ? `Could not open “${name}”` : "Could not create a document"}: ${messageOf(e)}`), "warn");
      if (from) await show(from);
    }
  };

  /**
   * 系统交来的文件（macOS 的打开方式、拖进窗口）：文库里的直接打开；用户目录下文库外的 Markdown 也直接打开、改动存回原文件
   * （不进文库列表、不同步）；不是 Markdown 的导入一份副本；用户目录外的读不了，说明怎么办。
   */
  const openPath = async (path: string) => {
    const found = await locateOpenedFile(path);
    if (found.kind === "library") {
      await refreshLibrary();
      return open(found.id);
    }
    if (found.kind === "outside") {
      await open(found.id);
      if (currentDocId() === found.id) say(() => t(`「${openDocName()}」在文库外：改动直接存回原文件，不出现在文库列表里，也不同步。`, `“${openDocName()}” is outside the library. Edits are saved to the original file, and it is not listed in the library or synced.`), "info");
      return;
    }
    if (found.kind === "unreadable") return say(() => t(`「${found.name}」不在用户文件夹里，应用没有权限读它。把它挪进用户文件夹，或者用「打开文件」选它导入一份。`, `“${found.name}” is outside your home folder, and Pairdown cannot read it there. Move it into your home folder or use Open File to import a copy.`), "warn");
    await create(found.text, found.name, () => t(`「${found.name}」不是 .md 文件，应用只原地编辑 Markdown 文件，已导入一份副本到文库。`, `“${found.name}” is not a Markdown file. Pairdown edits only Markdown files in place, so it imported a copy into the library.`));
  };

  const remove = async (id: string) => {
    const name = nameOf(id);
    // 删的是开着的这篇：先停下自动保存，免得删完又被写回去；没存的改动等删成了再丢，删不成接着存
    const resume = id === currentDocId() ? await holdDocument() : null;
    try {
      await removeDocument(id);
    } catch (e) {
      log.error("remove document failed", e);
      say(() => t(`没能删除「${name()}」：${messageOf(e)}`, `Could not delete “${name()}”: ${messageOf(e)}`), "warn");
      resume?.();
      return;
    }
    say(() => t(`已删除「${name()}」。`, `Deleted “${name()}”.`), "info");
    if (!resume) return;
    discardDocument();
    await openFallback(show);
  };

  const trashFolder = async (folder: string) => {
    const id = currentDocId();
    const containsCurrent = id?.startsWith(`${folder}/`);
    if (containsCurrent) {
      const saved = await flush();
      if (!saved.ok) return say(() => whyNotSaved(saved, t("删除文件夹", "delete the folder")), "warn");
    }
    const resume = containsCurrent ? await holdDocument() : null;
    const name = folder.slice(folder.lastIndexOf("/") + 1);
    try {
      await trashLibraryFolder(folder);
    } catch (error) {
      resume?.();
      return say(() => t(`没能将「${name}」移到废纸篓：${messageOf(error)}`, `Could not move “${name}” to the Trash: ${messageOf(error)}`), "warn");
    }
    if (resume) discardDocument();
    await refreshLibraryFolders();
    if (resume) await openFallback(show);
    else await refreshLibrary();
    say(() => t(`已将「${name}」移到废纸篓。`, `Moved “${name}” to the Trash.`), "info");
  };

  const restore = async (text: string) => {
    const id = currentDocId();
    if (!id) return;
    const saved = await flush();
    if (!saved.ok) return say(() => whyNotSaved(saved, t("恢复", "restore this version")), "warn");
    const mine = latestDocument();
    if (!(await addSnapshot(id, mine))) return say(() => t("没能把现在的内容先存成一个版本（存储满了），没有恢复。", "Could not save a version of the current content because storage is full. No version was restored."), "warn");
    // 存进历史要等一会儿，这期间又打的字、别处存的改动由 replaceDocument 在同一个排队任务里拦下（和同步拉取一样）
    const result = await replaceDocument(text, { id, text: mine });
    if (result === STALE) return say(() => t("恢复的时候这篇又改了，没有恢复。再点一次「恢复这个版本」。", "The document changed during the restore. Select “Restore this version” again."), "warn");
    if (!result.ok) return say(() => whyNotSaved(result, t("恢复", "restore this version")), "warn");
    await show(id);
    say(() => t("已恢复到这个版本。恢复前的内容在版本历史里。", "Restored this version. The previous content is in Version History."), "info");
  };

  /**
   * 开着的这篇在别处删了，选「存成新文档」：先建新的，建成了才丢开旧的；建不成什么都不动，内容还在编辑器里。
   * 名字沿用原来的（被占了再加序号）：回到窗口时列表已经重读过、里面没有这篇了，所以名字取 `openDocName`。
   */
  const rescue = async () => {
    const id = currentDocId();
    if (!id) return;
    let meta;
    try {
      meta = await createDocument(latestDocument(), openDocName() || undefined);
    } catch (e) {
      log.error("rescue document failed", e);
      return say(() => t(`没能存成新文档：${messageOf(e)}。内容还在这里，可以先用「另存为」存成文件。`, `Could not save a new document: ${messageOf(e)}. Your content is still here. Use Save As to keep a file copy.`), "warn");
    }
    discardDocument();
    if (!(await show(meta.id))) await openFallback(show);
    say(() => t(`已把这里的内容存成新文档「${displayName(meta) || meta.name}」。`, `Saved your content as a new document: “${displayName(meta) || meta.name}”.`), "info");
  };

  const duplicate = async (id: string) => {
    const source = allDocs().find((doc) => doc.id === id);
    if (!source) return;
    if (id === currentDocId() && !(await flush()).ok) {
      say(() => t("保存当前修改后才能复制这篇文档。", "Save your edits before duplicating this document."), "warn");
      return;
    }
    const read = await readDocument(id);
    if (read === null) throw new Error(t("文档已不存在。", "The document no longer exists."));
    const base = t(`${source.name} 副本`, `${source.name} copy`);
    const copy = await createDocument(read.text, base, dirOf(id).slice(0, -1), id);
    say(() => t(`已复制为「${copy.name}」。`, `Duplicated as “${copy.name}”.`), "info");
  };

  const move = async (id: string, folder: string) => {
    clearWarning();
    const name = nameOf(id);
    try {
      const { historyMoved } = await moveDocument(id, folder);
      expandFolderPath(folder);
      if (historyMoved) say(() => t(`已移动「${name()}」。`, `Moved “${name()}”.`), "info");
      else say(() => t(`已移动「${name()}」，但版本历史没能跟过去，还留在原位置。`, `Moved “${name()}”, but its version history could not be moved and stayed at the old location.`), "warn");
    } catch (e) {
      log.error("移动文档失败", e);
      say(() => t(`没能移动「${name()}」：${messageOf(e)}`, `Could not move “${name()}”: ${messageOf(e)}`), "warn");
    }
  };

  const abandon = async () => {
    discardDocument();
    await openFallback(show);
    say(() => t("已放弃这篇在别处删掉的文档。", "Discarded your copy of the document that was deleted elsewhere."), "info");
  };

  return (request: LibraryRequest) => {
    const run = async () => {
      switch (request.kind) {
        case "open":
          return open(request.id, request.find);
        case "history":
          return history(request.id);
        case "create":
          return create("", undefined, undefined, request.folder);
        case "duplicate":
          return duplicate(request.id);
        case "import":
          return create(request.text, request.name);
        case "openPath":
          return openPath(request.path);
        case "remove":
          return remove(request.id);
        case "move":
          return move(request.id, request.folder);
        case "trashFolder":
          return trashFolder(request.folder);
        case "restore":
          return restore(request.text);
        case "rescue":
          return rescue();
        case "abandon":
          return abandon();
      }
    };
    return run().catch((e: unknown) => {
      log.error("library request failed", request.kind, e);
      say(() => t(`出错了：${messageOf(e)}`, `Something went wrong: ${messageOf(e)}`), "warn");
    });
  };
}
