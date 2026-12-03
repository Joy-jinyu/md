import { log } from "../../log";
import { Clipboard, computed, signal, Storage, type Point } from "nsh";
import { messageOf } from "../../doc/message";
import { t } from "../../i18n";
import { IS_MACOS, createMacLibraryFolder, macLibraryFolders, macLibraryInfo, macLibraryPath, revealInFinder, revealLibraryLink, showDocumentMenu, trashMacLibraryFolder } from "../../platform";
import { cleanFileStem, dirOf } from "../../doc/file-name";
import { storageKind } from "../../store/backend";
import { allDocs } from "../../store/library";
import type { DocMeta } from "../../store/document-store";
import { say } from "./receipt";
import { requestLibrary } from "./requests";
import { panel } from "./panel-state";

const VIEW_KEY = "md.macosLibraryView";
const view = signal<"articles" | "tree">("articles");
const folders = signal<Awaited<ReturnType<typeof macLibraryFolders>> & { gateway: ReturnType<typeof gateway> }>();
const expanded = signal<ReadonlySet<string>>(new Set());
export const folderToTrash = signal<string | null>(null);
export const newFolderParent = signal<string | null>(null);
export const documentToMove = signal<DocMeta | null>(null);
export const fileInfo = signal<{ path: string; name: string; size: number; updatedAt: number } | null>(null);

let restored = false;
let viewChanged = false;
export function restoreLibraryView() {
  if (restored) return;
  restored = true;
  void Storage.getItem(VIEW_KEY).then((saved) => {
    if (!viewChanged && saved === "tree") view.set(saved);
  }).catch((error: unknown) => log.warn("读取文库视图失败", error));
}

export const supportsFileTree = () => IS_MACOS || storageKind().kind === "gateway";

const gateway = () => {
  const storage = storageKind();
  return storage.kind === "gateway" ? storage.gateway : undefined;
};

const documentFolders = computed(() => {
  const paths = new Set<string>();
  for (const doc of allDocs()) {
    for (let parent = dirOf(doc.id).slice(0, -1); parent; parent = dirOf(parent).slice(0, -1)) {
      paths.add(parent);
    }
  }
  return [...paths];
});

let scan = 0;
export async function refreshLibraryFolders() {
  const version = ++scan;
  try {
    const client = gateway();
    const next = IS_MACOS ? await macLibraryFolders() : {
      paths: client?.libraryActions()?.folders ? await client.listFolders() : documentFolders(),
      unavailableLinks: [],
    };
    if (version === scan && client === gateway()) folders.set({ gateway: client, ...next });
  } catch (error) {
    if (version === scan) say(() => t(`没能读取文件夹：${messageOf(error)}`, `Could not read folders: ${messageOf(error)}`), "warn");
  }
}

function setView(mode: "articles" | "tree") {
  viewChanged = true;
  view.set(mode);
  void Storage.setItem(VIEW_KEY, mode).catch((error: unknown) => log.warn("未能记住文库视图", error));
}

export const libraryView = view;
/** 换文库视图并记住（菜单栏「文章」「文件树」用）。 */
export const setLibraryView = setView;
export const libraryFolders = () => {
  const client = gateway();
  if (!IS_MACOS && !client) return [];
  const listing = folders();
  return (IS_MACOS || client?.libraryActions()?.folders) && listing && listing.gateway === client
    ? listing.paths : documentFolders();
};
export const unavailableLibraryLinks = () => IS_MACOS ? folders()?.unavailableLinks ?? [] : [];
export const folderExpanded = (path: string) => expanded().has(path);

export function toggleFolder(path: string) {
  const next = new Set(expanded());
  if (next.has(path)) next.delete(path);
  else next.add(path);
  expanded.set(next);
}

export function expandFolderPath(path: string) {
  const next = new Set(expanded());
  for (let folder = path; folder; folder = dirOf(folder).slice(0, -1)) next.add(folder);
  expanded.set(next);
}

export async function addFolder(parent: string, name: string) {
  const client = gateway();
  let path: string;
  if (IS_MACOS) {
    path = await createMacLibraryFolder(parent, name);
  } else {
    if (!client?.libraryActions()?.folders) throw new Error(t("网关不支持新建文件夹", "The gateway does not support creating folders"));
    const clean = cleanFileStem(name);
    if (!clean || clean !== name.trim() || clean.toLowerCase() === "assets") {
      throw new Error(t("请输入合法的文件夹名称", "Enter a valid folder name"));
    }
    path = parent ? `${parent}/${clean}` : clean;
    await client.createFolder(path);
  }
  if (parent && !folderExpanded(parent)) toggleFolder(parent);
  if (!folderExpanded(path)) toggleFolder(path);
  setView("tree");
  await refreshLibraryFolders();
}

export async function trashLibraryFolder(folder: string) {
  if (!folder) throw new Error(t("不能删除文库根目录", "Cannot delete the library root"));
  if (IS_MACOS) return trashMacLibraryFolder(folder);
  const client = gateway();
  if (!client?.libraryActions()?.trashFolder) throw new Error(t("网关不支持将文件夹移到废纸篓", "The gateway cannot move folders to Trash"));
  await client.trashFolder(folder);
}

function report(operation: () => Promise<void>) {
  void operation().catch((error: unknown) => say(() => messageOf(error), "warn"));
}

export function showLibraryLink(path: string) {
  report(() => revealLibraryLink(path));
}

export type LibraryMenuTarget = { folder: string; doc?: DocMeta; open?: () => void; focusSearch: () => void };

export type PreparedPath = { pending?: Promise<string>; path?: string };

export function libraryPathLookup(target: LibraryMenuTarget): (() => Promise<string>) | undefined {
  const client = gateway();
  const destination = target.doc?.id ?? target.folder;
  if (IS_MACOS) return () => macLibraryPath(destination, !target.doc);
  if (client?.libraryActions()) return () => client.filePath(destination, !target.doc);
  if (client && destination) return () => Promise.resolve(destination);
}

type LibraryAction = {
  testID?: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  checked?: boolean;
};

const separator = { type: "separator" } as const;
type LibraryMenuItem = LibraryAction | typeof separator;

export function libraryMenuItems(target: LibraryMenuTarget, readPrepared?: () => PreparedPath | undefined): LibraryMenuItem[] {
  const doc = target.doc;
  const client = gateway();
  const actions = client?.libraryActions();
  const destination = doc?.id ?? target.folder;
  const reveal = IS_MACOS ? revealInFinder : actions?.reveal ? client?.reveal : undefined;
  const path = libraryPathLookup(target);
  const groups: LibraryMenuItem[][] = [
    [
      ...(target.open ? [{ label: t("打开", "Open"), onSelect: target.open }] : []),
      ...(doc && IS_MACOS ? [{
        label: t("在新窗口打开", "Open in New Window"),
        disabled: !!doc.problem,
        onSelect: () => report(async () => (await import("../editor/DocumentWindow")).openDocumentWindow(doc.id)),
      }] : []),
    ],
    [
      { label: t("新建文件", "New File"), onSelect: () => requestLibrary({ kind: "create", folder: target.folder }) },
      ...(IS_MACOS || actions?.folders ? [{
        testID: "library-new-folder", label: t("新建文件夹…", "New Folder…"), onSelect: () => newFolderParent.set(target.folder),
      }] : []),
      { label: t("搜索", "Search"), onSelect: target.focusSearch },
    ],
    supportsFileTree() ? [
      { testID: "library-view-articles", label: t("文章（列表视图）", "Articles (List View)"), checked: view() === "articles", onSelect: () => setView("articles") },
      { testID: "library-view-tree", label: t("文件树（树状视图）", "File Tree (Tree View)"), checked: view() === "tree", onSelect: () => setView("tree") },
    ] : [],
    doc ? [
      { label: t("制作副本", "Duplicate"), disabled: !!doc.problem, onSelect: () => requestLibrary({ kind: "duplicate", id: doc.id }) },
      {
        testID: "doc-rename",
        label: supportsFileTree() ? t("改文库名…", "Rename…") : t("重命名文档…", "Rename Document…"),
        onSelect: () => panel.renaming.set(doc),
      },
      ...(IS_MACOS || actions?.folders ? [{
        testID: "doc-move", label: t("移动到文件夹…", "Move to Folder…"), disabled: !!doc.problem,
        onSelect: () => {
          documentToMove.set(doc);
          void refreshLibraryFolders();
        },
      }] : []),
      { testID: "doc-history", label: t("版本历史…", "Version History…"), onSelect: () => requestLibrary({ kind: "history", id: doc.id }) },
      ...(path && (IS_MACOS || actions) ? [{
        label: t("显示简介…", "Get Info…"), onSelect: () => report(async () => {
          const info = IS_MACOS ? await macLibraryInfo(doc.id) : { path: await path(), size: doc.size, updatedAt: doc.updatedAt };
          fileInfo.set({ ...info, name: doc.id.slice(doc.id.lastIndexOf("/") + 1) });
        }),
      }] : []),
      { testID: "doc-delete", label: t("删除…", "Delete…"), onSelect: () => panel.deleting.set(doc) },
    ] : target.folder && (IS_MACOS || actions?.trashFolder) ? [{
      testID: "folder-delete", label: t("删除文件夹…", "Delete Folder…"), onSelect: () => folderToTrash.set(target.folder),
    }] : [],
    [
      ...(path ? [{
        testID: "library-copy-path",
        label: IS_MACOS || actions ? t("复制文件路径", "Copy File Path") : t("复制文库内路径", "Copy Library-Relative Path"),
        onSelect: () => report(async () => {
          const prepared = readPrepared?.();
          const text = prepared?.path ?? await (prepared?.pending ?? path());
          if (await Clipboard.writeText(text) === "failed") throw new Error(t("没能复制文件路径。", "Could not copy the file path."));
        }),
      }] : []),
      ...(reveal ? [{
        testID: "library-reveal",
        label: t("在访达中显示", "Reveal in Finder"),
        onSelect: () => report(() => reveal(destination, !doc)),
      }] : []),
    ],
  ];
  return groups.filter((group) => group.length > 0).flatMap((group, index) => index ? [separator, ...group] : group);
}

export function showNativeLibraryMenu(target: LibraryMenuTarget, anchor?: Point) {
  return showDocumentMenu(libraryMenuItems(target), anchor);
}
