/**
 * 正文里的图片：粘贴 / 拖入 / 选择框插图（存进文档库、正文写相对路径）、粘贴网页带来的 data: 图片转存、外链图片转存到本地。
 * 存哪、怎么存都交给 store 的 documentStore（putAsset / transfer），传不传图床见 image-host.ts；这里只管拿字节、改正文里的地址、报结果。
 */
import { log } from "../../log";
import { Picker, signal } from "nsh";
import { chain, command, type RichEditorSession, type RichNodeJSON, setMeta, setNodeAttribute } from "nsh/base";
import { type Phrase, phrase, t } from "../../i18n";
import { messageOf } from "../../doc/message";
import { readImageFile } from "../../platform";
import { documentStore } from "../../store/backend";
import { AssetRejected, base64ToBytes, IMAGE_TYPES, isRelativeSrc } from "../../store/image-file";
import { openReadOnly } from "../../store/document";
import { currentDocId } from "../../store/library";
import { say } from "../library/receipt";
import { notUploadedText, placeImage, uploadTarget } from "./image-host";
import { eachNode, type Node } from "./outline";
import { selectionRange } from "./selection";

/** 选择框、网页拖放一次最多读多大的图：各后端里最宽的上限（网关、浏览器本地 10 MiB）；更细的上限由存储再查一遍。 */
const PICK_MAX_BYTES = 10 * 1024 * 1024;
/** 报结果时地址最长显示多少字。 */
const URL_SHOWN = 60;

const EXTENSIONS = Object.keys(IMAGE_TYPES);
const IMAGE_PATH = new RegExp(`\\.(?:${EXTENSIONS.join("|")})$`, "i");
/** 粘贴网页带进来的 data: 图片：只认 base64 的。 */
const DATA_IMAGE = /^data:image\/[a-z0-9.+-]+;base64,/i;
const EXTERNAL = /^https?:\/\//i;

export const isExternalSrc = (src: string) => EXTERNAL.test(src.trim());

const shortUrl = (url: string) => (url.length > URL_SHOWN ? `${url.slice(0, URL_SHOWN)}…` : url);

/** 正文列（连左右内边距各 32）占编辑区的比例和最窄宽度：宽窗口占 80%，不窄于 760；编辑区不到 760 时占满（2026-11-29 用户定）。 */
const COLUMN_SHARE = 0.8;
const COLUMN_MIN = 760;
const COLUMN_PADDING = 64;
/** 编辑区宽 `area` 时正文列的外宽。 */
export const columnOuterFor = (area: number) => Math.min(area, Math.max(COLUMN_MIN, Math.round(area * COLUMN_SHARE)));

const outer = signal(COLUMN_MIN);
/** 正文列的外宽（点，连内边距）：编辑器 content 的宽度。 */
export const columnOuterWidth = () => outer();
/** 正文列能放字的宽度（点）：图片按它算百分比宽度、限制最宽。 */
export const columnWidth = () => Math.max(120, outer() - COLUMN_PADDING);
/** 编辑器的 onLayout 报编辑区宽度，按它重算正文列。 */
export function noteEditorWidth(width: number) {
  const next = columnOuterFor(width);
  if (next !== outer()) outer.set(next);
}

/** 文档里的每张图：位置和地址。 */
export function imagesIn(doc: Node): { pos: number; src: string }[] {
  const found: { pos: number; src: string }[] = [];
  eachNode(doc, (node, pos) => {
    if (node.type === "image") found.push({ pos, src: String(node.attrs?.src ?? "") });
  });
  return found;
}

/** Markdown 正文里存在文档库里（相对路径）的图片有几张。 */
export const localImageCount = (doc: Node) => imagesIn(doc).filter((i) => isRelativeSrc(i.src)).length;

/**
 * 把文档里地址是 `from` 的图都换成 `to`（一次撤销）。正文在转存期间可能又改过，所以按地址重新找位置。
 * `ownStep: false`：不单独占一步撤销，跟着前一步（粘贴）一起撤（ProseMirror 的 addToHistory）。
 */
function replaceSrc(session: RichEditorSession, from: string, to: string, ownStep = true): number {
  const hits = imagesIn(session.getJSON() as Node).filter((i) => i.src === from);
  const steps = hits.map((h) => setNodeAttribute(h.pos, "src", to));
  if (hits.length > 0) session.run(chain(ownStep ? steps : [setMeta("addToHistory", false), ...steps]));
  return hits.length;
}

/** 选中的那张图片（节点选区）的位置；没选中图片是 null。 */
export function selectedImage(session: RichEditorSession): number | null {
  const { from, type } = selectionRange(session);
  return type === "node" && session.nodeAt(from)?.type === "image" ? from : null;
}

/** 选中的图片能不能设宽度 / 对齐：链接里的不能（写不成读得回来的 Markdown，见 to-markdown.ts 的 imageMarkdown）。 */
export function canResize(session: RichEditorSession): boolean {
  const at = selectedImage(session);
  return at !== null && !(session.nodeAt(at)?.marks ?? []).some((m) => m.type === "link");
}

/** 改选中图片的一个属性（宽度、对齐、替代文字）；没选中图片什么也不做。 */
export function setImageAttr(session: RichEditorSession, name: "width" | "align" | "alt", value: string | null) {
  const at = selectedImage(session);
  if (at !== null) session.run(setNodeAttribute(at, name, value));
}

/** 删掉选中的图片。 */
export function deleteImage(session: RichEditorSession) {
  if (selectedImage(session) !== null) session.run(command("deleteSelection"));
}

/** 命令「编辑替代文字」要展开输入框：图片操作条看到后展开、复位（命令只在选中图片时能用，那时操作条在）。 */
export const altEditRequest = signal(false);

function docIdOrSay(): string | null {
  const id = currentDocId();
  if (!id) say(() => t("还没有打开的文档，没法存图片", "Open a document before saving images"), "warn");
  return id;
}

/**
 * 一批图片字节传到图床或存进文档库（image-host.ts 定），在光标处插成图片。存不进去的逐张报原因，存进去的照样插；没传上图床、改存本地的也报。
 * `earlier`：之前就没读出来的几张的原因，和这里的一起报（回执只留最后一句）。
 */
export async function insertImageBytes(session: RichEditorSession, files: { name: string; data: Uint8Array }[], earlier: Phrase[] = []) {
  if (openReadOnly()) return say(() => t("这是只读文件，不能插入图片。", "This file is read-only, so images cannot be inserted."), "warn");
  if (files.length === 0) {
    if (earlier.length > 0) say(() => t(`没能插入图片：${earlier.map(phrase).join("；")}`, `Could not insert images: ${earlier.map(phrase).join("; ")}`), "warn");
    return;
  }
  const docId = docIdOrSay();
  if (!docId) return;
  const target = await uploadTarget(true, files.length);
  // 上传要几秒：马上说一声，免得以为没反应又贴一次
  if (target) say(() => t(`正在把 ${files.length} 张图片传到图床…`, `Uploading ${files.length === 1 ? "one image" : `${files.length} images`}…`), "info");
  const nodes: RichNodeJSON[] = [];
  const failed: Phrase[] = [...earlier];
  const local: Phrase[] = [];
  for (const f of files) {
    try {
      const placed = await placeImage(target, docId, f.data);
      const why = placed.notUploaded;
      if (why) local.push(() => t(`「${f.name}」${why}`, `${f.name}: ${why}`));
      nodes.push({ type: "image", attrs: { src: placed.src, alt: "" } });
    } catch (e) {
      log.warn("image not stored", e);
      failed.push(() => t(`「${f.name}」${messageOf(e)}`, `${f.name}: ${messageOf(e)}`));
    }
  }
  if (nodes.length > 0 && !session.insertContent(nodes)) failed.push(() => t("图片存好了，但插不进光标所在的位置", "The image was saved but could not be inserted at the cursor"));
  const parts: Phrase[] = [failed.length > 0 ? () => t(`没能插入图片：${failed.map(phrase).join("；")}`, `Could not insert images: ${failed.map(phrase).join("; ")}`) : "", notUploadedText(local)].filter(Boolean);
  if (parts.length > 0) say(() => parts.map(phrase).join(t("。", ". ")), "warn");
  else if (target) say(() => t(`${nodes.length} 张图片已传到图床`, `Uploaded ${nodes.length === 1 ? "one image" : `${nodes.length} images`}`), "info");
}

/** 「插入图片」：弹系统的选择框选图（可以多选），存进文档库后插到光标处。 */
export async function pickImages(session: RichEditorSession) {
  try {
    const picked = await Picker.pickFiles({ multiple: true, filters: [{ name: t("图片", "Image"), extensions: EXTENSIONS }], maxSize: PICK_MAX_BYTES });
    const tooBig = picked.filter((p) => p.status === "tooLarge" || !p.file).map((p) => p.name);
    if (tooBig.length > 0) say(() => t(`「${tooBig.join("」「")}」超过 10 MB，先压缩一下再插入`, tooBig.length === 1 ? `${tooBig[0]} exceeds the 10 MB limit. Compress it before inserting.` : `${tooBig.join(", ")} exceed the 10 MB limit. Compress them before inserting.`), "warn");
    const files = await Promise.all(picked.filter((p) => p.file).map(async (p) => ({ name: p.name, data: new Uint8Array(await p.file!.arrayBuffer()) })));
    await insertImageBytes(session, files);
  } catch (e) {
    log.error("pick images failed", e);
    say(() => t(`没能打开选择框：${messageOf(e)}`, `Could not open the file picker: ${messageOf(e)}`), "warn");
  }
}

/** 系统交来的本地图片（拖进窗口、访达里复制的文件，绝对路径）：读出字节再插。读不了的报原因。 */
export async function insertImageFiles(session: RichEditorSession, paths: string[]) {
  const files: { name: string; data: Uint8Array }[] = [];
  const failed: string[] = [];
  const tooBig: Phrase[] = [];
  for (const path of paths) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    try {
      files.push({ name, data: await readImageFile(path) });
    } catch (e) {
      log.warn("dropped image unreadable", e);
      if (e instanceof AssetRejected) tooBig.push(() => t(`「${name}」${e.message}`, `${name}: ${e.message}`));
      else failed.push(name);
    }
  }
  if (tooBig.length > 0) say(() => t(`没能插入图片：${tooBig.map(phrase).join("；")}`, `Could not insert images: ${tooBig.map(phrase).join("; ")}`), "warn");
  if (failed.length > 0) say(() => t(`读不了「${failed.join("」「")}」：应用只能读文库和「下载」文件夹里的文件。先把图片放进这两处之一，或者复制图片本身再粘贴`, `Could not read ${failed.join(", ")}. Move the image to the library or Downloads folder, or copy and paste the image itself.`), "warn");
  await insertImageBytes(session, files);
}

export const isImagePath = (path: string) => IMAGE_PATH.test(path);

/** 粘贴后多久内去找贴进来的 data: 图片（毫秒）：编辑器什么时候把粘贴落进文档不确定（钩子返回以后的某一轮），找到为止。 */
const DATA_IMAGE_TRIES = [0, 50, 200, 600];

const dataSources = (session: RichEditorSession) => new Set(imagesIn(session.getJSON() as Node).map((i) => i.src).filter((s) => DATA_IMAGE.test(s)));

/**
 * 粘贴网页 / Word 带进来的 data: 图片：贴进来以后逐张存进文档库，地址换成相对路径，替换跟着粘贴那一步一起撤销。存不进去的（SVG、太大）留着原样并报原因。
 * 在粘贴落进文档之前调（handlePaste 里）：只处理这次贴进来的，文档里原来就有的 data: 图片不动（`before`）。
 * 原来就有一张一模一样的 data: 图片时，这次贴进来的那张也不动（按地址分不出是哪一张）。
 */
export function storeDataImages(session: RichEditorSession, tries = DATA_IMAGE_TRIES, before = dataSources(session)) {
  const [wait, ...rest] = tries;
  if (wait === undefined) return;
  setTimeout(() => {
    const sources = [...dataSources(session)].filter((s) => !before.has(s));
    if (sources.length === 0) storeDataImages(session, rest, before);
    else void storeSources(session, sources);
  }, wait);
}

/** 设置了图床、且选过「以后不再问」才传图床（这里不弹框问），否则存本地。 */
async function storeSources(session: RichEditorSession, sources: string[]) {
  const docId = docIdOrSay();
  if (!docId) return;
  const target = await uploadTarget(false, sources.length);
  const failed: string[] = [];
  const local: Phrase[] = [];
  for (const src of sources) {
    try {
      const placed = await placeImage(target, docId, base64ToBytes(src.slice(src.indexOf(",") + 1)));
      if (placed.notUploaded) local.push(placed.notUploaded);
      replaceSrc(session, src, placed.src, false);
    } catch (e) {
      log.warn("pasted data image not stored", e);
      failed.push(messageOf(e));
    }
  }
  const parts: Phrase[] = [
    failed.length > 0 ? () => t(`粘贴进来的图片有 ${failed.length} 张没能存进文档库，正文里还是原来的内嵌数据：${[...new Set(failed)].join("；")}`, `Could not save ${failed.length === 1 ? "one pasted image" : `${failed.length} pasted images`} to the library. The original image data is still embedded: ${[...new Set(failed)].join("; ")}`) : "",
    notUploadedText(local),
  ].filter(Boolean);
  if (parts.length > 0) say(() => parts.map(phrase).join(t("。", ". ")), "warn");
}

/** 下好了、正文里却一处都没换成（转存期间那张图被删了、地址改了）。 */
const NO_REFERENCE = Symbol();
const missingReference = () => t("图片已下到本地，但正文里没找到原地址（转存期间改过），正文没有改", "The image was downloaded. The original address could not be found because the document changed during the download.");

/** 转存一张外链图片：成了把正文里这个地址都换成相对路径；失败不改正文，返回原因。正文里一处都没换成也算没成。 */
async function transferOne(session: RichEditorSession, docId: string, url: string): Promise<string | typeof NO_REFERENCE | null> {
  try {
    return replaceSrc(session, url, await documentStore.transfer!(docId, url)) > 0 ? null : NO_REFERENCE;
  } catch (e) {
    log.warn("image not transferred", e);
    return messageOf(e);
  }
}

/** 「转存到本地」：选中的那张外链图片。 */
export async function transferImage(session: RichEditorSession, url: string) {
  const docId = docIdOrSay();
  if (!docId) return;
  const why = await transferOne(session, docId, url);
  if (why === NO_REFERENCE) say(() => `${shortUrl(url)}${t("：", ": ")}${missingReference()}`, "warn");
  else if (why) say(() => t(`没能转存 ${shortUrl(url)}：${why}。正文没有改`, `Could not save ${shortUrl(url)}: ${why}. The document was not changed.`), "warn");
  else say(() => t("已转存到本地，正文里的地址换成了相对路径", "The image was saved locally and its address was updated to a relative path."), "info");
}

/** 「把这篇的外链图片都转存到本地」：一张张转，逐张报结果。 */
export async function transferAllImages(session: RichEditorSession) {
  const docId = docIdOrSay();
  if (!docId) return;
  const urls = [...new Set(imagesIn(session.getJSON() as Node).map((i) => i.src.trim()))].filter(isExternalSrc);
  if (urls.length === 0) return say(() => t("这篇没有外链图片", "This document has no linked images."), "info");
  const failed: Phrase[] = [];
  for (const url of urls) {
    const why = await transferOne(session, docId, url);
    if (why) failed.push(() => `${shortUrl(url)}${t("：", ": ")}${why === NO_REFERENCE ? missingReference() : why}`);
  }
  const done = urls.length - failed.length;
  if (failed.length === 0) say(() => t(`${done} 张外链图片都转存到本地了`, `Saved all ${done} linked ${done === 1 ? "image" : "images"} locally`), "info");
  else say(() => t(`转存了 ${done} 张，${failed.length} 张没转成（正文里还是原地址）：${failed.map(phrase).join("；")}`, `Saved ${done} locally. Could not save ${failed.length}; their addresses were not changed: ${failed.map(phrase).join("; ")}`), "warn");
}

/** 开着的所见即所得编辑页（源码视图里是 null）：编辑页外层收到拖进窗口的图片时交给它。 */
let target: (() => RichEditorSession | null) | null = null;

/** 编辑页挂上时登记自己；返回撤销登记的函数（切文档时旧页撤掉）。 */
export function attachImageTarget(get: () => RichEditorSession | null): () => void {
  target = get;
  return () => {
    if (target === get) target = null;
  };
}

/** 拖进窗口的本地图片（macOS 应用，绝对路径）：插到开着的文档里光标处。 */
export function dropImages(paths: string[]) {
  const session = target?.();
  if (!session) return say(() => t("现在不能插入图片（源码视图里，或者还没有打开文档）。切回所见即所得再拖进来", "Open a document in rich-text mode before dropping in an image."), "warn");
  void insertImageFiles(session, paths);
}

/** 网页里拖进来的一个文件：浏览器只给文件本身、不给路径（`onFileDrop` 的 `files`，nsh 0.7.0 起有）。 */
export interface DroppedFile {
  file: File | null;
  name: string;
  status: "read" | "tooLarge";
}

/** 网页里拖进窗口的文件：图片插到开着的文档里光标处，别的文件不管。 */
export function dropImageFiles(files: DroppedFile[]) {
  const images = files.filter((f) => isImagePath(f.name));
  if (images.length === 0) return;
  const session = target?.();
  if (!session) return say(() => t("现在不能插入图片（源码视图里，或者还没有打开文档）。切回所见即所得再拖进来", "Open a document in rich-text mode before dropping in an image."), "warn");
  void readDropped(session, images);
}

/** 一张张读：太大的先按大小拒（不读进内存），读不出来的只少这一张，原因和存不进去的一起报。 */
async function readDropped(session: RichEditorSession, files: DroppedFile[]) {
  const read: { name: string; data: Uint8Array }[] = [];
  const failed: string[] = [];
  for (const f of files) {
    if (f.status !== "read" || !f.file) {
      failed.push(t(`「${f.name}」太大，浏览器没读进来`, `${f.name} is too large for the browser to read`));
      continue;
    }
    if (f.file.size > PICK_MAX_BYTES) {
      failed.push(t(`「${f.name}」超过 10 MB，先压缩一下再插入`, `${f.name} exceeds the 10 MB limit. Compress it before inserting.`));
      continue;
    }
    try {
      read.push({ name: f.name, data: new Uint8Array(await f.file.arrayBuffer()) });
    } catch (e) {
      log.warn("dropped image unreadable", e);
      failed.push(t(`「${f.name}」读不出来（${messageOf(e)}）`, `Could not read ${f.name} (${messageOf(e)})`));
    }
  }
  await insertImageBytes(session, read, failed);
}

/** 粘贴的内容里有 data: 图片（网页、Word 里复制的）：编辑器照常贴进来以后，由 `storeDataImages` 存进文档库。 */
export const carriesDataImages = (clipboard: { text: string; html: string }) => /data:image\//i.test(clipboard.html || clipboard.text);
