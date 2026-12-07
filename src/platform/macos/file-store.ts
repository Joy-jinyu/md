/**
 * macOS 的文库文件夹（实施计划 10.2）：`~/Documents/Pairdown` 里（含子文件夹）的每个 .md / .markdown 文件是一篇，id 是文库内的相对路径。
 * 版本是内容的 SHA-256：只要内容变了就变，和改动时间无关（别的程序改了文件、时间和大小都没变也能发现），和网关一样。
 * 写入先写同目录下的临时文件再改名盖过去：rename 在同一个文件系统里是原子的，中途断电不留半个文件。
 * nsh 0.6.0 没有监听文件的接口，外面改了靠窗口重新获得焦点时比对（编辑页的 checkExternal）。
 * 要 nsh.json 的 `capabilities.fs` 给这个文件夹读写、`capabilities.homeDir` 给出用户目录。
 */
import { log } from "../../log";
import { t } from "../../i18n";
import { DOC_EXT } from "../../doc/doc-ext";
import { headOf } from "../../doc/excerpt";
import { cleanFileStem, dirOf, stemOf as stemWith } from "../../doc/file-name";
import { ASSET_DIR } from "../../../gateway/src/protocol";
import { type DocMeta, type DocProblem, type DocumentStore, isOutsideId, NameTaken, ReadOnlyFile, type ReadResult, type WriteResult } from "../../store/document-store";
import { AssetRejected, assetName, assetPathFromSrc, assetSrc, checkImage, mimeOf, sniffImage } from "../../store/image-file";

/** 给人看的文库位置。 */
export const LIBRARY_FOLDER = "~/Documents/Pairdown";

/** nsh 一次最多写 8 MiB（fs.writeFile 的上限，2026-11-25 实测超了报 ERR_OUT_OF_RANGE）：更大的文件读进来也存不回去，不打开。 */
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** 往子文件夹里找 .md 最多找几层：防止链接环、巨大的目录树拖住启动。 */
const MAX_DEPTH = 6;

type Fs = typeof import("fs/promises");
const fsModule = (): Promise<Fs> => import("fs/promises");

let home: string | null = null;

/** 用户目录，要 `capabilities.homeDir`。 */
async function homeDir(): Promise<string> {
  home ??= (await import("os")).homedir();
  return home;
}

/** 文库的绝对路径。 */
export async function libraryRoot(): Promise<string> {
  return `${await homeDir()}/Documents/Pairdown`;
}

const codeOf = (e: unknown) => (typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined);

/** 写入时的临时文件名（点开头，列表里看不见）。 */
const TEMP_FILE = /^\.pairdown-[0-9a-f-]+\.tmp$/;

/** 文库里一篇的 id 合不合规：相对路径、`/` 分隔、不含 `..` 和空段、不碰隐藏文件、以 .md / .markdown 结尾。不合规抛错。 */
export function checkId(id: string): void {
  const bad = !validLibraryPath(id) || !DOC_EXT.test(id);
  if (bad) throw new Error(t(`文档路径不对：${id}`, `Invalid document path: ${id}`));
}

/**
 * 文库外文档（id 是绝对路径）合不合规：在用户目录下、不含 `..`、`.` 和空段、以 .md / .markdown 结尾。不合规抛错。
 * 点开头的文件夹可以（如 `~/.claude/CLAUDE.md`）：这些文件是用户自己从访达交来的，nsh.json 的 `capabilities.fs` 也只给到用户目录。
 */
async function checkOutsidePath(path: string): Promise<void> {
  const prefix = `${await homeDir()}/`;
  const rest = path.startsWith(prefix) ? path.slice(prefix.length) : "";
  const bad = !rest || path.includes("\\") || path.includes("\u0000") || rest.split("/").some((part) => part === "" || part === "." || part === "..") || !DOC_EXT.test(path);
  if (bad) throw new Error(t(`文档路径不对：${path}`, `Invalid document path: ${path}`));
}

/** 一篇文档在磁盘上的绝对路径：文库里的按相对路径接在文库后面，文库外的就是 id 本身。都先校验。 */
async function docPath(id: string): Promise<string> {
  if (isOutsideId(id)) {
    await checkOutsidePath(id);
    return id;
  }
  checkId(id);
  return `${await libraryRoot()}/${id}`;
}

/** 文库内路径校验在文件、文件夹和系统菜单之间共用。 */
function validLibraryPath(path: string): boolean {
  return !path.includes("\\") && !path.includes("\u0000") && path.split("/").every((part) => part !== "" && !part.startsWith("."));
}

function checkFolder(path: string) {
  if (path === "") return;
  if (!validLibraryPath(path) || path.split("/").length > MAX_DEPTH || path.split("/").includes(ASSET_DIR)) {
    throw new Error(t("文件夹路径无效", "Invalid library folder path"));
  }
}

export async function macLibraryPath(id: string, folder = false): Promise<string> {
  if (!folder) return docPath(id);
  checkFolder(id);
  const root = await libraryRoot();
  return id ? `${root}/${id}` : root;
}

export async function macLibraryLinkPath(path: string): Promise<string> {
  if (!validLibraryPath(path)) throw new Error(t("链接路径无效", "Invalid library link path"));
  return `${await libraryRoot()}/${path}`;
}

export async function macTrashFolderPath(folder: string): Promise<string> {
  if (!folder) throw new Error(t("不能删除文库根目录", "Cannot delete the library root"));
  return existingLibraryFolderPath(await fsModule(), await libraryRoot(), folder);
}

async function existingLibraryFolderPath(fs: Fs, root: string, folder: string): Promise<string> {
  checkFolder(folder);
  let path = root;
  for (const part of folder ? folder.split("/") : []) {
    path += `/${part}`;
    if (part.normalize("NFKC").toLowerCase() === ASSET_DIR || !isDir((await fs.lstat(path)).mode)) {
      throw new Error(t("文件夹路径无效", "Invalid library folder path"));
    }
  }
  return path;
}

const baseOf = (id: string) => id.slice(id.lastIndexOf("/") + 1);
const stemOf = (id: string) => stemWith(id, DOC_EXT);
const extOf = (id: string) => DOC_EXT.exec(id)?.[0] ?? ".md";
const hashOf = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
const bytesOf = (text: string) => new TextEncoder().encode(text).length;
/** BOM 原样留在文字里（写回时原样写出去）；不是合法 UTF-8 时抛错，不按替换字符硬读（存回去会把原文写坏）。 */
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** 字节 → 文字；不是 UTF-8 是 null。 */
function decode(bytes: Uint8Array): string | null {
  try {
    // 测试替身给的字节过桥后是普通数组（nsh 的测试桥只留数据，2026-11-25 实测），转回来；真机上本来就是 Uint8Array
    return utf8.decode(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
  } catch (e) {
    if (e instanceof TypeError) return null;
    throw e;
  }
}

function metaOf(id: string, size: number, updatedAt: number, version: string, problem?: DocProblem): DocMeta {
  const meta: DocMeta = { id, name: stemOf(id), title: "", updatedAt, version, size };
  return problem ? { ...meta, problem } : meta;
}

/** stat 的 mode 里的文件类型位（POSIX S_IFMT / S_IFDIR / S_IFREG）。不用 Stats 的 isDirectory()：只看数据，测试的替身也能给。 */
const S_IFMT = 0o170000;
const isDir = (mode: number) => (mode & S_IFMT) === 0o040000;
const isFile = (mode: number) => (mode & S_IFMT) === 0o100000;
const isLink = (mode: number) => (mode & S_IFMT) === 0o120000;
/** stat 的 mode 里属主的写权限位（POSIX S_IWUSR）。 */
const OWNER_WRITE = 0o200;

/**
 * 文库外的文件直接写进原文件，不走临时文件 + 改名：改名会把符号链接换成普通文件、丢掉权限、硬链接和访达标签，
 * 只读文件也会被盖掉（改名只要文件夹可写）。代价是写到一半断电可能留下半个文件。没有写权限抛 ReadOnlyFile。
 */
async function writeInPlace(fs: Fs, path: string, text: string) {
  checkWriteSize(text);
  try {
    await fs.writeFile(path, text);
  } catch (e) {
    const code = codeOf(e);
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") throw new ReadOnlyFile(t(`「${baseOf(path)}」是只读文件（或在只读文件夹里），改动存不进去`, `“${baseOf(path)}” is read-only (or in a read-only folder), so changes cannot be saved`));
    throw e;
  }
}

type UnavailableLink = { path: string; reason: "outside" | "missing" | "unavailable" };
type FolderListing = { paths: string[]; unavailableLinks: UnavailableLink[] };

/** 不跟着链接出文库；仍由 nsh 检查链接链条及磁盘上的实际权限。 */
function pointsOutside(root: string, path: string, target: string): boolean {
  let depth = path.split("/").length - 1;
  if (target.startsWith("/")) {
    if (target === root) return false;
    if (!target.startsWith(`${root}/`)) return true;
    target = target.slice(root.length + 1);
    depth = 0;
  }
  for (const part of target.split("/")) {
    if (part === "..") depth -= 1;
    else if (part && part !== ".") depth += 1;
    if (depth < 0) return true;
  }
  return false;
}

/** `sweep`：顺手删掉上次写到一半留下的临时文件（应用启动后第一次列表时）。 */
async function walk(fs: Fs, root: string, rel: string, depth: number, out: string[], sweep: boolean, listing?: FolderListing) {
  for (const name of await fs.readdir(rel ? `${root}/${rel}` : root)) {
    const path = rel ? `${rel}/${name}` : name;
    const abs = `${root}/${path}`;
    if (sweep && TEMP_FILE.test(name)) await fs.unlink(abs).catch((e: unknown) => log.warn("old temp file not removed", path, e));
    if (name.startsWith(".")) continue;
    let linked = false;
    try {
      let { mode } = await fs.lstat(abs);
      linked = isLink(mode);
      if (linked) {
        // 不 stat 库外目标：真机上 nsh 对授权范围外的目标一律报 EACCES（目标不存在也一样），分不出「不存在」
        if (pointsOutside(root, path, await fs.readlink(abs))) {
          listing?.unavailableLinks.push({ path, reason: "outside" });
          continue;
        }
        ({ mode } = await fs.stat(abs));
      }
      if (isDir(mode) && depth < MAX_DEPTH) {
        if (listing && name === ASSET_DIR) continue;
        await walk(fs, root, path, depth + 1, out, sweep, listing);
        listing?.paths.push(path);
      }
      else if (isFile(mode) && DOC_EXT.test(name)) out.push(path);
    } catch (e) {
      if (linked) {
        const missing = codeOf(e) === "ENOENT" || (e instanceof Error && e.message.startsWith("ENOENT:"));
        listing?.unavailableLinks.push({ path, reason: missing ? "missing" : "unavailable" });
      }
      log.warn("library entry skipped", path, e);
    }
  }
}

/** 每个文件上次读出的结果（编码问题、开头一段），按改动时间和大小认：没变就不再整篇读一遍。 */
const inspected = new Map<string, { mtimeMs: number; size: number; problem?: DocProblem; head?: string }>();

/** nsh 的 fs 没有按长度读，只能整篇读：顺便判 UTF-8、取开头给列表摘要。 */
async function inspect(fs: Fs, path: string, mtimeMs: number, size: number): Promise<{ problem?: DocProblem; head?: string }> {
  const seen = inspected.get(path);
  if (seen && seen.mtimeMs === mtimeMs && seen.size === size) return seen;
  const text = decode(await fs.readFile(path));
  const found = text === null ? { problem: "not-utf8" as const } : { head: headOf(text) };
  inspected.set(path, { mtimeMs, size, ...found });
  return found;
}

/** 列表里的一项：太大的、不是 UTF-8 的标上 problem（照样列出来，不能打开）。读不了的返回 null。 */
async function describe(fs: Fs, root: string, id: string): Promise<DocMeta | null> {
  try {
    const stat = await fs.stat(`${root}/${id}`);
    if (stat.size > MAX_FILE_BYTES) return metaOf(id, stat.size, stat.mtimeMs, "", "too-large");
    const { problem, head } = await inspect(fs, `${root}/${id}`, stat.mtimeMs, stat.size);
    const meta = metaOf(id, stat.size, stat.mtimeMs, "", problem);
    return head === undefined ? meta : { ...meta, head };
  } catch (e) {
    log.warn("library file skipped", id, e);
    return null;
  }
}

/** 读一篇的原文（`path` 已经过 `docPath` 校验）；没有是 null。太大、不是 UTF-8 抛给人看的错。 */
async function readText(fs: Fs, path: string, id: string): Promise<string | null> {
  if (!(await fs.exists(path))) return null;
  try {
    if ((await fs.stat(path)).size > MAX_FILE_BYTES) throw new Error(t(`「${id}」超过 8 MB，应用存不回去，所以不打开`, `“${id}” exceeds 8 MB. Pairdown cannot save it back, so it was not opened.`));
    const text = decode(await fs.readFile(path));
    if (text === null) throw new Error(t(`「${id}」不是 UTF-8 编码的文本，打不开（先用别的工具转成 UTF-8）`, `“${id}” is not UTF-8 text. Convert it to UTF-8 before opening it.`));
    return text;
  } catch (e) {
    if (codeOf(e) === "ENOENT") return null;
    throw e;
  }
}

/**
 * 先写同目录下的临时文件（点开头，列表里看不见），再改名盖过去；中途失败删掉临时文件。
 * `before`：改名前最后再查一次（新建时查目标还空着）。nsh 的 fs 没有独占创建（`wx`）和硬链接，只能把查和改名挨得尽量近。
 */
function checkWriteSize(data: string | Uint8Array) {
  if ((typeof data === "string" ? bytesOf(data) : data.length) > MAX_FILE_BYTES) throw new Error(t("这篇超过 8 MB，应用一次写不进去。拆成几篇再存", "This document exceeds 8 MB. Split it into smaller documents to save it."));
}

async function writeAtomic(fs: Fs, path: string, data: string | Uint8Array, before?: () => Promise<void>) {
  checkWriteSize(data);
  const temp = `${dirOf(path)}.pairdown-${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, data);
    await before?.();
    await fs.rename(temp, path);
  } catch (e) {
    if (await fs.exists(temp).catch(() => false)) await fs.unlink(temp).catch((err: unknown) => log.warn("temp file left behind", err));
    throw e;
  }
}

async function written(fs: Fs, path: string, id: string, text: string): Promise<DocMeta> {
  const stat = await fs.stat(path);
  return { ...metaOf(id, stat.size, stat.mtimeMs, hashOf(text)), head: headOf(text) };
}

/**
 * 目标名字空着才行。只改大小写时（访达默认不分大小写）`exists` 查到的可能就是它自己：
 * nsh 的 stat 不给 inode，改看文件夹里有没有一个名字一字不差的别的文件。
 */
async function freeTarget(fs: Fs, root: string, id: string, from?: string) {
  const taken = () => new NameTaken(t(`文库里已经有「${id}」了`, `The library already contains “${id}”`), id);
  if (from === undefined || from.toLowerCase() !== id.toLowerCase()) {
    if (await fs.exists(`${root}/${id}`)) throw taken();
    return;
  }
  const dir = dirOf(id) ? `${root}/${dirOf(id).slice(0, -1)}` : root;
  if ((await fs.readdir(dir)).includes(baseOf(id))) throw taken();
}

let swept = false;

async function listLibrary(fs: Fs, root: string): Promise<DocMeta[]> {
  const ids: string[] = [];
  await walk(fs, root, "", 0, ids, !swept);
  swept = true;
  return (await Promise.all(ids.map((id) => describe(fs, root, id)))).filter((m): m is DocMeta => m !== null);
}

async function ready() {
  const [fs, root] = await Promise.all([fsModule(), libraryRoot()]);
  await fs.mkdir(root, { recursive: true });
  return { fs, root };
}

const fileName = (dir: string, name: string, ext = ".md") => `${dir}${cleanFileStem(name) || "未命名"}${ext}`;

export async function macLibraryFolders(): Promise<FolderListing> {
  const { fs, root } = await ready();
  const listing: FolderListing = { paths: [], unavailableLinks: [] };
  await walk(fs, root, "", 0, [], false, listing);
  return listing;
}

export async function createMacLibraryFolder(parent: string, name: string): Promise<string> {
  const clean = cleanFileStem(name);
  if (!clean || clean !== name.trim() || clean === ASSET_DIR) throw new Error(t("请输入合法的文件夹名称", "Enter a valid folder name"));
  const folder = parent ? `${parent}/${clean}` : clean;
  const path = await macLibraryPath(folder, true);
  const { fs } = await ready();
  if (await fs.exists(path)) throw new Error(t("这个文件夹已经存在", "This folder already exists"));
  await fs.mkdir(path);
  return folder;
}

export async function macLibraryInfo(id: string) {
  const path = await macLibraryPath(id);
  const fs = await fsModule();
  const info = await fs.stat(path);
  return { path, size: info.size, updatedAt: info.mtimeMs };
}

const pendingWrites = new Map<string, Promise<unknown>>();
function serializeWrite<T>(path: string, action: () => Promise<T>): Promise<T> {
  const next = (pendingWrites.get(path) ?? Promise.resolve()).catch(() => undefined).then(action);
  pendingWrites.set(path, next);
  return next.finally(() => {
    if (pendingWrites.get(path) === next) pendingWrites.delete(path);
  });
}

async function createMacLibraryDocument(name: string, text: string, folder = "", sourceId?: string): Promise<DocMeta> {
  checkFolder(folder);
  if (sourceId) checkId(sourceId);
  const { fs, root } = await ready();
  const id = fileName(folder ? `${folder}/` : "", name, sourceId ? extOf(sourceId) : ".md");
  return serializeWrite(`${root}/${id}`, async () => {
    const free = () => freeTarget(fs, root, id);
    await free();
    await writeAtomic(fs, `${root}/${id}`, text, free);
    return written(fs, `${root}/${id}`, id, text);
  });
}

async function renameMacFile(fs: Fs, root: string, id: string, to: string): Promise<DocMeta> {
  if (!(await fs.exists(`${root}/${id}`))) throw new Error(t("这篇文档已经不在了（可能在别处删掉了）", "This document is no longer available. It may have been deleted elsewhere."));
  if (to !== id) {
    await freeTarget(fs, root, to, id);
    await fs.rename(`${root}/${id}`, `${root}/${to}`);
  }
  const stat = await fs.stat(`${root}/${to}`);
  const { head } = inspected.get(`${root}/${id}`) ?? {};
  const meta = metaOf(to, stat.size, stat.mtimeMs, "");
  return head === undefined ? meta : { ...meta, head };
}

export function createFileStore(): DocumentStore {
  return {
    async list() {
      const { fs, root } = await ready();
      return listLibrary(fs, root);
    },
    async read(id): Promise<ReadResult | null> {
      const [{ fs }, path] = await Promise.all([ready(), docPath(id)]);
      const text = await readText(fs, path, id);
      if (text === null) return null;
      // 文库外的文件没有属主写权限（只读、访达里锁定）：只给看，不去写
      const readOnly = isOutsideId(id) && ((await fs.stat(path)).mode & OWNER_WRITE) === 0;
      return readOnly ? { text, version: hashOf(text), readOnly } : { text, version: hashOf(text) };
    },
    async write(id, text, baseVersion): Promise<WriteResult> {
      const [{ fs }, path] = await Promise.all([ready(), docPath(id)]);
      return serializeWrite(path, async () => {
        const now = await readText(fs, path, id);
        if (now === null) return { ok: false, version: "" };
        const version = hashOf(now);
        if (version !== baseVersion) return { ok: false, version };
        if (isOutsideId(id)) await writeInPlace(fs, path, text);
        else await writeAtomic(fs, path, text);
        return { ok: true, meta: await written(fs, path, id, text) };
      });
    },
    create: createMacLibraryDocument,
    async rename(id, name) {
      checkId(id);
      const { fs, root } = await ready();
      return renameMacFile(fs, root, id, fileName(dirOf(id), name, extOf(id)));
    },
    async move(id, folder) {
      checkId(id);
      const { fs, root } = await ready();
      await existingLibraryFolderPath(fs, root, folder);
      const linked = () => new Error(t("这篇是符号链接或特殊文件，或者放在链接文件夹里，不能移动。请在访达里移动它指向的文件。", "This document is a symbolic link or special file, or sits in a linked folder, so it cannot be moved. Move the file it points to in Finder."));
      if (dirOf(id)) await existingLibraryFolderPath(fs, root, dirOf(id).slice(0, -1)).catch(() => { throw linked(); });
      const entry = await fs.lstat(`${root}/${id}`).catch(() => null);
      if (entry && !isFile(entry.mode)) throw linked();
      const to = (folder ? `${folder}/` : "") + baseOf(id);
      return serializeWrite(`${root}/${to}`, () => renameMacFile(fs, root, id, to));
    },
    async remove(id) {
      checkId(id);
      const { fs, root } = await ready();
      if (await fs.exists(`${root}/${id}`)) await fs.unlink(`${root}/${id}`);
    },
    async putAsset(docId, bytes) {
      const doc = await docPath(docId);
      const name = assetName(bytes, checkImage(bytes, MAX_FILE_BYTES));
      const { fs } = await ready();
      const dir = `${dirOf(doc)}${ASSET_DIR}`;
      const path = `${dir}/${name}`;
      if (!(await fs.exists(path))) {
        await fs.mkdir(dir, { recursive: true });
        await writeAtomic(fs, path, bytes);
      }
      return assetSrc(name);
    },
    /**
     * nsh 0.6.0 的 fs 没有 realpath，解不了符号链接：assets/ 里的符号链接指向文库外时，能不能读到全靠 nsh.json 的 `capabilities.fs`
     * （给到用户目录）。读到的字节照样按文件头认，不是图片就不显示。
     * 文库外的文档只认它自己所在文件夹里（及子文件夹）的 assets/，`..` 不出这个文件夹。
     */
    async getAsset(docId, src) {
      const doc = await docPath(docId);
      const outside = isOutsideId(docId);
      const rel = assetPathFromSrc(outside ? baseOf(docId) : docId, src);
      if (!rel) return null;
      const { fs, root } = await ready();
      const path = outside ? dirOf(doc) + rel : `${root}/${rel}`;
      if (!(await fs.exists(path))) return null;
      if ((await fs.stat(path)).size > MAX_FILE_BYTES) throw new Error(t(`图片「${rel}」超过 8 MB，不显示`, `“${rel}” exceeds the 8 MB image limit`));
      const raw = await fs.readFile(path);
      const bytes = raw instanceof Uint8Array ? raw : Uint8Array.from(raw);
      const ext = sniffImage(bytes);
      return ext ? { mime: mimeOf(ext), bytes } : null;
    },
  };
}

/** 系统交来的文件在哪、能怎么开（`locateFile`）。 */
export type LocatedFile =
  /** 文库里的一篇。 */
  | { kind: "library"; id: string }
  /** 用户目录下文库外的 Markdown 文件：id 是绝对路径，原地编辑。 */
  | { kind: "outside"; id: string }
  /** 读得到但不能原地编辑（不是 .md / .markdown）：导入一份副本。 */
  | { kind: "copy"; name: string; text: string }
  /** 读不到（不在用户目录里，nsh.json 的 `capabilities.fs` 只给到用户目录）。 */
  | { kind: "unreadable"; name: string };

/** 系统交来的文件（打开方式、拖进窗口）：先在这里读一遍，读不了、太大、不是 UTF-8 都在换掉当前文档之前说清楚。 */
export async function locateFile(path: string): Promise<LocatedFile> {
  const root = await libraryRoot();
  // 访达默认不分大小写，同一个文件可能换了大小写或 Unicode 写法交来；经符号链接文件夹交来的认不出（nsh 没有 realpath）
  const fold = (p: string) => p.normalize("NFC").toLowerCase();
  if (fold(path).startsWith(fold(`${root}/`))) {
    const id = path.normalize("NFC").slice(root.normalize("NFC").length + 1);
    checkId(id);
    return { kind: "library", id };
  }
  const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.(md|markdown|mdown|txt)$/i, "") || "未命名";
  const fs = await fsModule();
  // 读不到多半是 ERR_ACCESS_DENIED：不在用户目录里（如 /Volumes 下的移动硬盘）
  const unreadable = (e: unknown): LocatedFile => {
    log.warn("opened file unreadable", e);
    return { kind: "unreadable", name };
  };
  let size: number;
  try {
    size = (await fs.stat(path)).size;
  } catch (e) {
    return unreadable(e);
  }
  if (size > MAX_FILE_BYTES) throw new Error(t(`「${name}」超过 8 MB，应用存不回去，所以不打开`, `“${name}” exceeds 8 MB. Pairdown cannot save it back, so it was not opened.`));
  let bytes: Uint8Array;
  try {
    bytes = await fs.readFile(path);
  } catch (e) {
    return unreadable(e);
  }
  const text = decode(bytes);
  if (text === null) throw new Error(t(`「${name}」不是 UTF-8 编码的文本，打不开`, `“${name}” cannot be opened because it is not UTF-8 text`));
  const inPlace = await checkOutsidePath(path).then(() => true, () => false);
  return inPlace ? { kind: "outside", id: path } : { kind: "copy", name, text };
}

/** 系统交来的一个本地文件（拖进窗口的图片）的字节；应用只能读用户目录，别处抛 ERR_ACCESS_DENIED。超过 8 MiB 不读，抛 AssetRejected。 */
export async function readFileBytes(path: string): Promise<Uint8Array> {
  const fs = await fsModule();
  if ((await fs.stat(path)).size > MAX_FILE_BYTES) throw new AssetRejected(t("图片超过 8 MB，先压缩一下再放进来", "Compress the image to 8 MB or less before inserting it"));
  const raw = await fs.readFile(path);
  return raw instanceof Uint8Array ? raw : Uint8Array.from(raw);
}
