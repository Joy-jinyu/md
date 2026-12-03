import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, link, lstat, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Library } from "../src/library.mts";
import * as P from "../src/protocol.ts";
import { codeOf, PNG, resultOf, setup, until } from "./helpers.mts";

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
type Docs = { docs: { path: string; problem?: string }[] };

test("非 UTF-8 文档：read 回 not-utf8，list 标出来，write 不覆盖", async (t) => {
  const { dir, connect } = await setup(t);
  const gbk = Buffer.from([0xc4, 0xe3, 0xba, 0xc3]);
  await writeFile(join(dir, "gbk.md"), gbk);
  await writeFile(join(dir, "ok.md"), "好");
  const c = await connect();
  assert.equal(codeOf(await c.request("read", { path: "gbk.md" })), "not-utf8");
  const { docs } = resultOf<Docs>(await c.request("list"));
  assert.deepEqual(docs.map((d) => [d.path, d.problem]), [["gbk.md", "not-utf8"], ["ok.md", undefined]]);
  assert.equal(codeOf(await c.request("write", { path: "gbk.md", text: "坏", baseVersion: sha(gbk) })), "not-utf8");
  assert.ok((await readFile(join(dir, "gbk.md"))).equals(gbk));
});

test("文档太大：read / write / create 回 too-large，list 标出来", async (t) => {
  const { dir, connect } = await setup(t);
  await writeFile(join(dir, "big.md"), Buffer.alloc(P.MAX_DOC_BYTES + 1, 0x61));
  const c = await connect();
  assert.equal(codeOf(await c.request("read", { path: "big.md" })), "too-large");
  assert.deepEqual(resultOf<Docs>(await c.request("list")).docs.map((d) => d.problem), ["too-large"]);
  const { version } = resultOf<{ version: string }>(await c.request("create", { path: "a.md", text: "a" }));
  const text = "a".repeat(P.MAX_DOC_BYTES + 1);
  assert.equal(codeOf(await c.request("write", { path: "a.md", text, baseVersion: version })), "too-large");
  assert.equal(codeOf(await c.request("create", { path: "b.md", text })), "too-large");
  assert.equal(await readFile(join(dir, "a.md"), "utf8"), "a");
});

test("文库内的符号链接指向隐藏文件 / 非 .md / assets 外：read、getAsset 都拒绝", async (t) => {
  const { dir, connect } = await setup(t);
  await mkdir(join(dir, ".git"));
  await writeFile(join(dir, ".git", "config"), "secret");
  await writeFile(join(dir, ".git", "x.md"), "secret");
  await writeFile(join(dir, "notes.txt"), "secret");
  await mkdir(join(dir, "assets"));
  await symlink(join(dir, ".git", "config"), join(dir, "leak.md"));
  await symlink(join(dir, "notes.txt"), join(dir, "txt.md"));
  await symlink(join(dir, ".git"), join(dir, "g"));
  await symlink(join(dir, ".git", "config"), join(dir, "assets", "x.png"));
  await writeFile(join(dir, "img.png"), PNG);
  await symlink(join(dir, "img.png"), join(dir, "assets", "y.png"));
  const c = await connect();
  for (const path of ["leak.md", "txt.md", "g/x.md"]) assert.equal(codeOf(await c.request("read", { path })), "bad-path", path);
  for (const src of ["assets/x.png", "assets/y.png"]) assert.equal(codeOf(await c.request("getAsset", { src })), "bad-path", src);
});

test("写符号链接文档：写到链接指向的文件，链接本身不变", async (t) => {
  const { dir, connect } = await setup(t);
  await writeFile(join(dir, "a.md"), "A");
  await symlink(join(dir, "a.md"), join(dir, "alias.md"));
  const c = await connect();
  const { version } = resultOf<{ version: string }>(await c.request("read", { path: "alias.md" }));
  resultOf(await c.request("write", { path: "alias.md", text: "B", baseVersion: version }));
  assert.ok((await lstat(join(dir, "alias.md"))).isSymbolicLink());
  assert.equal(await readFile(join(dir, "a.md"), "utf8"), "B");
  assert.deepEqual((await readdir(dir)).sort(), ["a.md", "alias.md"]);
});

test("启动时清掉残留的临时文件，别的隐藏文件不动", async (t) => {
  const { dir } = await setup(t);
  await mkdir(join(dir, "sub"));
  await writeFile(join(dir, ".pairdown-0123456789ab.tmp"), "x");
  await writeFile(join(dir, "sub", ".pairdown-ba9876543210.tmp"), "x");
  await writeFile(join(dir, ".keep"), "x");
  await Library.open(dir, () => undefined);
  assert.deepEqual(await readdir(dir), [".keep", "sub"]);
  assert.deepEqual(await readdir(join(dir, "sub")), []);
});

// Linux 上 Node 的递归监听不是系统原生的，它自己逐个目录 lstat，碰到读不了的目录会在内部抛 EACCES（2026-11-25 CI 实测），
// 这条在 Linux 上跳过；网关在 Linux 上遇到读不了的子目录是已知问题，见 README
test("list：读不了的子目录跳过并记日志，别的照常列", { skip: process.platform === "linux" }, async (t) => {
  const { dir, logs, connect } = await setup(t);
  await mkdir(join(dir, "locked"));
  await writeFile(join(dir, "locked", "x.md"), "x");
  await writeFile(join(dir, "a.md"), "a");
  await chmod(join(dir, "locked"), 0o000);
  try {
    const c = await connect();
    assert.deepEqual(resultOf<Docs>(await c.request("list")).docs.map((d) => d.path), ["a.md"]);
    assert.ok(logs.some((l) => l.includes("locked") && !l.includes(dir)), logs.join("\n"));
  } finally {
    await chmod(join(dir, "locked"), 0o755);
  }
});

// root 不受文件权限限制，这条在 root 下跳过
test("只读文件、只读文件夹里的文档：read 标 readOnly，write / create / putAsset 回 no-access，原文不变，不记成内部错误", { skip: process.getuid?.() === 0 }, async (t) => {
  const { dir, logs, connect } = await setup(t);
  await mkdir(join(dir, "locked"));
  await writeFile(join(dir, "locked", "in-dir.md"), "a");
  await mkdir(join(dir, "pics", "assets"), { recursive: true });
  await chmod(join(dir, "pics", "assets"), 0o555);
  await writeFile(join(dir, "ro.md"), "b");
  await writeFile(join(dir, "rw.md"), "c");
  await chmod(join(dir, "ro.md"), 0o444);
  await chmod(join(dir, "locked"), 0o555);
  try {
    const c = await connect();
    const cases: [string, boolean, string][] = [["locked/in-dir.md", true, "a"], ["ro.md", true, "b"], ["rw.md", false, "c"]];
    for (const [path, readOnly, text] of cases) {
      const r = resultOf<{ text: string; version: string; readOnly?: boolean }>(await c.request("read", { path }));
      assert.equal(r.readOnly === true, readOnly, path);
      if (!readOnly) continue;
      assert.equal(codeOf(await c.request("write", { path, text: "x", baseVersion: r.version })), "no-access", path);
      assert.equal(await readFile(join(dir, path), "utf8"), text, path);
    }
    assert.equal(codeOf(await c.request("create", { path: "locked/new.md", text: "x" })), "no-access");
    for (const doc of ["locked/in-dir.md", "pics/a.md"]) assert.equal(codeOf(await c.request("putAsset", { doc, data: PNG.toString("base64") })), "no-access", doc);
    assert.ok(!logs.some((l) => l.includes("EACCES")), logs.join("\n"));
  } finally {
    await chmod(join(dir, "locked"), 0o755);
    await chmod(join(dir, "pics", "assets"), 0o755);
  }
});

test("create 的上级是文件 → bad-path，不是 exists", async (t) => {
  const { dir, connect } = await setup(t);
  await writeFile(join(dir, "x"), "x");
  const c = await connect();
  resultOf(await c.request("create", { path: "a.md", text: "a" }));
  for (const path of ["a.md/b.md", "x/b.md"]) assert.equal(codeOf(await c.request("create", { path, text: "b" })), "bad-path", path);
});

test("rename：目标是源的硬链接 → exists；只改大小写照常改", async (t) => {
  const { dir, connect } = await setup(t);
  const c = await connect();
  resultOf(await c.request("create", { path: "a.md", text: "A" }));
  await link(join(dir, "a.md"), join(dir, "b.md"));
  assert.equal(codeOf(await c.request("rename", { path: "a.md", to: "b.md" })), "exists");
  assert.deepEqual((await readdir(dir)).sort(), ["a.md", "b.md"]);
  resultOf(await c.request("create", { path: "c.md", text: "C" }));
  resultOf(await c.request("rename", { path: "c.md", to: "C.md" }));
  assert.ok((await readdir(dir)).includes("C.md"));
});

test("assets 判断不被大小写折叠绕过（aſsets）", async (t) => {
  const { dir, connect } = await setup(t);
  await mkdir(join(dir, "assets"));
  const c = await connect();
  for (const path of ["aſsets/x.md", "AſSETS/x.md", "n/aſsets/x.md"]) {
    assert.equal(codeOf(await c.request("create", { path, text: "x" })), "bad-path", path);
  }
  assert.deepEqual(await readdir(join(dir, "assets")), []);
});

test("监听：一批改动里有文件读不了，其余照常推", async (t) => {
  const { dir, connect } = await setup(t);
  await writeFile(join(dir, "a.md"), "a");
  await writeFile(join(dir, "b.md"), "b");
  const c = await connect();
  await writeFile(join(dir, "b.md"), "b2");
  await chmod(join(dir, "b.md"), 0o000);
  await writeFile(join(dir, "a.md"), "a2");
  try {
    await until(() => c.events.flatMap((e) => e.changes).find((x) => x.path === "a.md" && x.version === sha("a2")));
  } finally {
    await chmod(join(dir, "b.md"), 0o644);
  }
});

test("监听：目录改名、删除 → 推 relist", async (t) => {
  const { dir, connect } = await setup(t);
  await mkdir(join(dir, "notes"));
  await writeFile(join(dir, "notes", "a.md"), "a");
  const c = await connect();
  await rename(join(dir, "notes"), join(dir, "notes2"));
  await until(() => c.signals.find((s) => s.type === "relist"));
  c.signals.length = 0;
  await rm(join(dir, "notes2"), { recursive: true });
  await until(() => c.signals.find((s) => s.type === "relist"));
});

test("list 带 head：开头最多 HEAD_BYTES 字节，按字符边界截断，去掉 BOM", async (t) => {
  const { dir, connect } = await setup(t);
  await writeFile(join(dir, "a.md"), "# 标题\n正文");
  await writeFile(join(dir, "bom.md"), `${String.fromCharCode(0xfeff)}# 有 BOM`);
  await writeFile(join(dir, "empty.md"), "");
  // "a" 加汉字（3 字节），第 512 字节落在汉字中间
  const long = "a" + "汉".repeat(400);
  await writeFile(join(dir, "long.md"), long);
  await writeFile(join(dir, "gbk.md"), Buffer.from([0xc4, 0xe3, 0xba, 0xc3]));
  const c = await connect();
  type HeadDocs = { docs: { path: string; head?: string; problem?: string }[] };
  const docs = resultOf<HeadDocs>(await c.request("list")).docs;
  const head = (p: string) => docs.find((d) => d.path === p)?.head;
  assert.equal(head("a.md"), "# 标题\n正文");
  assert.equal(head("bom.md"), "# 有 BOM");
  assert.equal(head("empty.md"), "");
  const cut = head("long.md");
  assert.ok(cut !== undefined);
  assert.ok(!cut.includes("�"));
  assert.ok(Buffer.byteLength(cut, "utf8") <= P.HEAD_BYTES);
  assert.equal(cut, "a" + "汉".repeat(170));
  assert.ok(long.startsWith(cut));
  const gbk = docs.find((d) => d.path === "gbk.md");
  assert.equal(gbk?.problem, "not-utf8");
  assert.equal("head" in (gbk ?? {}), false);
});

test("list 带 head：四字节字符被截在中间也不留半个", async (t) => {
  const { dir, connect } = await setup(t);
  // 2 字节前缀 + 表情（4 字节）：512 = 2 + 4×127 + 2，最后一个表情只读到一半
  await writeFile(join(dir, "emoji.md"), "ab" + "😀".repeat(200));
  const c = await connect();
  const { docs } = resultOf<{ docs: { head?: string }[] }>(await c.request("list"));
  assert.equal(docs[0].head, "ab" + "😀".repeat(127));
});
