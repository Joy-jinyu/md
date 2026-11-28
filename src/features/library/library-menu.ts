import { Clipboard, computed, signal, Storage, type Point } from "nsh";
import { messageOf } from "../../doc/message";
import { t } from "../../i18n";
import { IS_MACOS, createMacLibraryFolder, macLibraryFolders, macLibraryInfo, macLibraryPath, revealInFinder, showDocumentMenu } from "../../platform";
import { cleanFileStem, dirOf } from "../../doc/file-name";
import { storageKind } from "../../store/backend";
import { allDocs } from "../../store/library";
import type { DocMeta } from "../../store/document-store";
import { say } from "./receipt";
import { requestLibrary } from "./requests";
import { panel } from "./panel-state";

const VIEW_KEY = "md.macosLibraryView";
const view = signal<"articles" | "tree">("articles");
const folders = signal<{ gateway: ReturnType<typeof gateway>; paths: string[] }>();
const expanded = signal<ReadonlySet<string>>(new Set());
export const newFolderParent = signal<string | null>(null);
export const fileInfo = signal<{ path: string; name: string; size: number; updatedAt: number } | null>(null);

let restored = false;
let viewChanged = false;
export function restoreLibraryView() {
  if (restored) return;
  restored = true;
  void Storage.getItem(VIEW_KEY).then((saved) => {
    if (!viewChanged && saved === "tree") view.set(saved);
  }).catch((error: unknown) => console.warn("读取文库视图失败", error));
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
    const next = IS_MACOS ? await macLibraryFolders()
      : client?.libraryActions()?.folders ? await client.listFolders() : documentFolders();
    if (version === scan && client === gateway()) folders.set({ gateway: client, paths: next });
  } catch (error) {
    if (version === scan) say(() => t(`没能读取文件夹：${messageOf(error)}`, `Could not read folders: ${messageOf(error)}`), "warn");
  }
}

function setView(mode: "articles" | "tree") {
  viewChanged = true;
  view.set(mode);
  void Storage.setItem(VIEW_KEY, mode).catch((error: unknown) => console.warn("未能记住文库视图", error));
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
export const folderExpanded = (path: string) => expanded().has(path);

export function toggleFolder(path: string) {
  const next = new Set(expanded());
  if (next.has(path)) next.delete(path);
  else next.add(path);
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

function report(operation: () => Promise<void>) {
  void operation().catch((error: unknown) => say(() => messageOf(error), "warn"));
}

export type LibraryMenuTarget = { folder: string; doc?: DocMeta; open?: () => void; focusSearch: () => void };

type LibraryAction = {
  testID?: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  checked?: boolean;
};

const separator = { type: "separator" } as const;
type LibraryMenuItem = LibraryAction | typeof separator;

export function libraryMenuItems(target: LibraryMenuTarget): LibraryMenuItem[] {
  const doc = target.doc;
  const client = gateway();
  const actions = client?.libraryActions();
  const destination = doc?.id ?? target.folder;
  const reveal = IS_MACOS ? revealInFinder : actions?.reveal ? client?.reveal : undefined;
  const path = () => IS_MACOS ? macLibraryPath(destination, !doc)
    : actions && client ? client.filePath(destination, !doc) : Promise.resolve(destination);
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
      { testID: "doc-rename", label: t("改文库名…", "Rename…"), onSelect: () => panel.renaming.set(doc) },
      { testID: "doc-history", label: t("版本历史…", "Version History…"), onSelect: () => requestLibrary({ kind: "history", id: doc.id }) },
      ...(IS_MACOS || actions ? [{
        label: t("显示简介…", "Get Info…"), onSelect: () => report(async () => {
          const info = IS_MACOS ? await macLibraryInfo(doc.id) : { path: await path(), size: doc.size, updatedAt: doc.updatedAt };
          fileInfo.set({ ...info, name: doc.id.slice(doc.id.lastIndexOf("/") + 1) });
        }),
      }] : []),
      { testID: "doc-delete", label: t("删除…", "Delete…"), onSelect: () => panel.deleting.set(doc) },
    ] : [],
    [
      ...(IS_MACOS || (client && (destination || actions)) ? [{
        testID: "library-copy-path",
        label: IS_MACOS || actions ? t("复制文件路径", "Copy File Path") : t("复制文库内路径", "Copy Library-Relative Path"),
        onSelect: () => report(async () => {
          if (await Clipboard.writeText(await path()) === "failed") throw new Error(t("没能复制文件路径。", "Could not copy the file path."));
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
