import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
// 旧版（单篇）的正文键：存进去的那篇启动时原地成为文档库的第一篇
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

const WEB = { platform: "web" as const, width: 1280, height: 760 };
const openDoc = (doc: string) => open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: doc } });

/** 正文列：窗口居中的 760 列，左右内边距 32，能放字的宽 696。 */
const COLUMN_LEFT = (WEB.width - 760) / 2 + 32;
const COLUMN_WIDTH = 760 - 64;

test("a short table spans the text column, its columns sharing the width", async () => {
  const app = await openDoc("| A | B |\n| --- | --- |\n| 1 | 2 |\n");
  await app.waitFor("text:B");
  const b = app.layout("id:editor >> text:B");
  // 两列平分 696：第二列从正文列中间开始；按内容定宽时它紧挨着第一列，离左边不到 60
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
