import type { RichEditorSession, RichNodeJSON } from "nsh/base";
import { type Node, nodeSize } from "./outline";

/** 上一次拿到的整篇：修订号、文档、每个顶层块的起点和大小（起点从 0 算，和 ProseMirror 的位置一样）。 */
interface Snapshot {
  revision: number;
  doc: RichNodeJSON;
  starts: number[];
  sizes: number[];
  size: number;
}

/**
 * 快照（修订号 `from`）之后的事务记到了哪个修订号（`upTo`），打字改到的顶层块，那时整篇的大小，
 * 有没有不能只取一块的改动（`other`）。
 */
interface Since {
  from: number;
  upTo: number;
  block: number | null;
  size: number;
  other: boolean;
}

interface Tracked {
  /** 已经送到的事务里最后一个的修订号：每个事务让修订号加一，事件按顺序送到。 */
  delivered: number;
  snap: Snapshot | null;
  since: Since | null;
}

const tracked = new WeakMap<RichEditorSession, Tracked>();

function snapshot(revision: number, doc: RichNodeJSON): Snapshot {
  const sizes = ((doc as Node).content ?? []).map(nodeSize);
  let at = 0;
  const starts = sizes.map((s) => {
    const start = at;
    at += s;
    return start;
  });
  return { revision, doc, starts, sizes, size: at + 2 };
}

/** `pos` 落在第几个顶层块里（最后一个起点不大于它的块）。 */
function blockAt(snap: Snapshot, pos: number): number {
  let lo = 0;
  let hi = snap.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (snap.starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * 记下修订号 `rev` 的事务。只有它送到时编辑器还停在 `rev`（之后没有别的改动）才信这时的光标；
 * 不是打字、让文档变短（盖掉了选区）、改到第二个块、中间漏了事务，都记成 other，下次整篇重取。
 */
function note(session: RichEditorSession, since: Since, snap: Snapshot, rev: number, tr: { docChanged?: boolean; origin?: string }): Since {
  if (since.other || since.upTo !== rev - 1) return { ...since, upTo: rev, other: true };
  if (!tr.docChanged) return { ...since, upTo: rev };
  if (tr.origin !== "input" || session.revision !== rev) return { ...since, upTo: rev, other: true };
  const size = session.characters("nodeSize");
  if (size < since.size) return { ...since, upTo: rev, size, other: true };
  // 块变长以后光标会越过下一块原来的起点：减去至今的大小差，回到打字前光标在的地方再找
  const at = blockAt(snap, (session.selection.head ?? 0) - (size - snap.size));
  const other = since.block !== null && since.block !== at;
  return { ...since, upTo: rev, block: at, size, other };
}

/** 开始记一个会话的事务，建会话时调一次。 */
export function trackDoc(session: RichEditorSession) {
  tracked.set(session, { delivered: session.revision, snap: null, since: null });
  session.on("transaction", (value) => {
    const state = tracked.get(session);
    if (!state) return;
    const rev = state.delivered + 1;
    const { snap, since } = state;
    // 编号是自己数的：数到编辑器前面了（有事务没让修订号加一），就不信这一段，按编辑器的修订号重新数
    if (rev > session.revision) {
      tracked.set(session, { ...state, delivered: session.revision, since: since && { ...since, other: true } });
      return;
    }
    // 快照之前的事务已经在快照里了
    const next = snap && since && rev > snap.revision ? note(session, since, snap, rev, value as { docChanged?: boolean; origin?: string }) : since;
    tracked.set(session, { ...state, delivered: rev, since: next });
  });
}

/** 只换掉打字改到的那一块；核对不上（事务没看全、位置出界、类型变了、大小对不上）返回 null。 */
function patched(session: RichEditorSession, snap: Snapshot, since: Since, revision: number): Snapshot | null {
  if (since.other || since.block === null || since.from !== snap.revision || since.upTo !== revision) return null;
  const i = since.block;
  const total = session.characters("nodeSize");
  if (snap.starts[i] > total - 2 || (session.resolve(snap.starts[i]) as { depth?: number }).depth !== 0) return null;
  const content = (snap.doc as Node).content ?? [];
  const next = session.nodeAt(snap.starts[i]) as Node | null;
  if (!next || next.type !== content[i]?.type) return null;
  const size = nodeSize(next);
  const delta = size - snap.sizes[i];
  // 这一块大小没变就不信：记下的可能是一块没改的，真改了的那块会留着旧内容
  if (delta === 0 || snap.size + delta !== total) return null;
  const doc = { ...(snap.doc as Node), content: content.map((n, k) => (k === i ? next : n)) } as RichNodeJSON;
  const sizes = snap.sizes.map((s, k) => (k === i ? size : s));
  const starts = snap.starts.map((s, k) => (k > i ? s + delta : s));
  return { revision, doc, starts, sizes, size: snap.size + delta };
}

/**
 * 会话当前的文档 JSON。整篇 getJSON 在 30 万字符的文档上约 87ms（2026-11-30 web host 实测），停手后的统计、自动保存都要它：
 * 同一个修订号只取一次；上次之后只是在一个顶层块里打字的，只向编辑器要这一块（`trackDoc` 记的）。拿到的对象是共享的，只读，不能改。
 */
export function currentDoc(session: RichEditorSession): RichNodeJSON {
  const revision = session.revision;
  const state = tracked.get(session) ?? { delivered: revision, snap: null, since: null };
  const { snap, since } = state;
  if (snap && snap.revision === revision) return snap.doc;
  const next = (snap && since && patched(session, snap, since, revision)) || snapshot(revision, session.getJSON());
  const fresh: Since = { from: next.revision, upTo: next.revision, block: null, size: next.size, other: false };
  tracked.set(session, { ...state, snap: next, since: fresh });
  return next.doc;
}
