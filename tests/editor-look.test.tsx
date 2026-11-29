import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
// 旧版（单篇）的正文键：存进去的那篇启动时原地成为文档库的第一篇
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

const WEB = { platform: "web" as const, width: 1280, height: 760 };
const openDoc = (doc: string) => open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: doc } });

/** 正文列：占编辑区 80%（1280 宽时 1024）、居中，左右内边距 32，能放字的宽 960。 */
const COLUMN_OUTER = WEB.width * 0.8;
const COLUMN_LEFT = (WEB.width - COLUMN_OUTER) / 2 + 32;
const COLUMN_WIDTH = COLUMN_OUTER - 64;

test("the text column takes 80% of a wide window, at least 760, and the whole of a narrow one", async () => {
  const wide = await openDoc("hello\n");
  await wide.waitFor("text:hello");
  expect(Math.round(wide.layout("id:editor >> text:hello")?.x ?? 0)).toBe(COLUMN_LEFT);

  const middle = await open("../App.tsx", { platform: "web", width: 900, height: 760, storage: { [DOC_KEY]: "hello\n" } });
  await middle.waitFor("text:hello");
  expect(Math.round(middle.layout("id:editor >> text:hello")?.x ?? 0)).toBe((900 - 760) / 2 + 32);

  const narrow = await open("../App.tsx", { platform: "web", width: 375, height: 760, storage: { [DOC_KEY]: "hello\n" } });
  await narrow.waitFor("text:hello");
  expect(Math.round(narrow.layout("id:editor >> text:hello")?.x ?? 0)).toBe(32);
});

test("a short table spans the text column, its columns sharing the width", async () => {
  const app = await openDoc("| A | B |\n| --- | --- |\n| 1 | 2 |\n");
  await app.waitFor("text:B");
  const b = app.layout("id:editor >> text:B");
  // 两列平分 960：第二列从正文列中间开始；按内容定宽时它紧挨着第一列，离左边不到 60
  expect((b?.x ?? 0) - COLUMN_LEFT).toBeGreaterThan(COLUMN_WIDTH / 2 - 20);
  expect((b?.x ?? 0) - COLUMN_LEFT).toBeLessThan(COLUMN_WIDTH / 2 + 40);
});

test("a done task shows a check mark in its box, an open one shows none", async () => {
  const done = await openDoc("- [x] bought milk\n");
  await done.waitFor("text:bought milk");
  expect(done.texts()).toContain("✓");

  const openTask = await openDoc("- [ ] buy milk\n");
  await openTask.waitFor("text:buy milk");
  expect(openTask.texts()).not.toContain("✓");
});
