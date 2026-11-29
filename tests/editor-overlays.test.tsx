import { expect, open as openEn, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
// 旧版（单篇）的正文键：存进去的那篇启动时原地成为文档库的第一篇
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";
import { columnOuterFor } from "../src/features/editor/images";

const WEB = { platform: "web" as const, width: 1280, height: 760 };
const openDoc = (doc: string, size: { width?: number } = {}) => open("../App.tsx", { ...WEB, ...size, storage: { [DOC_KEY]: doc } });
type App = Awaited<ReturnType<typeof openDoc>>;

const filler = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of filler text.`).join("\n\n");
const lower = `# Prompt\n\n${filler}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nAbove the formula.\n\n$$\nx^2\n$$\n\nBelow the formula.\n`;

/** 正文列左边：列居中，左右内边距 32。 */
const columnLeft = (width: number) => (width - columnOuterFor(width)) / 2 + 32;

/** 浮层左边落在光标处：光标在行首时就是正文列左边，打了 `/` 之类的字往右多几个点。 */
function expectNear(x: number, caret: number) {
  expect(x).toBeGreaterThanOrEqual(caret - 2);
  expect(x).toBeLessThanOrEqual(caret + 12);
}

/** 在「Above the formula.」后面新起一行，用斜杠菜单插入公式块，等编辑框出来。 */
async function insertFormula(app: App) {
  await app.waitFor("text:Below the formula.");
  await app.press("text:Above the formula.", { position: { x: 4, y: 15 } });
  await app.keyboard.press("end");
  await app.keyboard.press("enter");
  for (const key of ["/", "g", "s"]) {
    await app.keyboard.press(key);
    await app.wait(100);
  }
  await app.waitFor("id:slash-menu");
  await app.keyboard.press("enter");
  await app.waitFor("id:atom-prompt");
}

test("the receipt has an opaque card, so a table under it does not show through", async () => {
  const app = await openDoc(`# Receipt\n\n${filler}\n\n| Name | Role |\n| --- | --- |\n| Alice | Writer |\n`);
  await app.waitFor("text:Paragraph 1 of filler text.");
  await app.keyboard.press("mod+shift+s");
  await app.waitFor("id:receipt");
  // 颜色是 #rrggbbaa：透明度 ff 才是不透明
  const color = app.viewStyle("id:receipt-card")?.backgroundColor ?? "";
  expect(color).toHaveLength(9);
  expect(color.slice(7)).toBe("ff");
});

test("a formula inserted at the start of a line opens its editor inside the text column", async () => {
  const app = await openDoc(lower);
  await insertFormula(app);
  expectNear(app.layout("id:atom-prompt")?.x ?? 0, columnLeft(WEB.width));
});

test("in an 800 wide window the inserted formula's editor still starts at the caret", async () => {
  const app = await openDoc(lower, { width: 800 });
  await insertFormula(app);
  const x = app.layout("id:atom-prompt")?.x ?? 0;
  expect(x).toBeGreaterThanOrEqual(16);
  expectNear(x, columnLeft(800));
});

test("in a narrow window the formula editor keeps clear of both window edges", async () => {
  const app = await openDoc(lower, { width: 400 });
  await insertFormula(app);
  const box = app.layout("id:atom-prompt");
  expect(box?.x ?? 0).toBeGreaterThanOrEqual(16);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(400 - 16);
});

test("editing a footnote definition is titled Footnote", async () => {
  const app = await openDoc("See [^one] here.\n\n[^one]: The note text.\n");
  await app.waitFor("label:脚注 one：The note text.");
  await app.press("id:footnote-ref-one");
  await app.waitFor("id:atom-bar");
  await app.press("label:编辑源码");
  await app.waitFor("id:atom-prompt");
  expect(app.texts()).toContain("脚注");
  expect(app.texts()).not.toContain("原文（HTML 块、定义行）");
  await app.type("label:脚注", " More.");
  await app.press("应用");
  await app.setLifecycle("background");
  expect(app.storage()[DOC_KEY]).toBe("See [^one] here.\n\n[^one]: The note text. More.\n");
});

test("in a narrow window the find bar keeps Close next to the search field", async () => {
  const app = await openDoc("# Narrow\n\nSome text here.\n", { width: 400 });
  await app.waitFor("text:Some text here.");
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-bar");
  const field = app.layout("id:find-query");
  const close = app.layout("label:关闭查找");
  expect(close?.y).toBe(field?.y);
  expect((close?.x ?? 0) + (close?.width ?? 0)).toBeLessThanOrEqual(400);
  expect(app.layout("label:区分大小写")?.y ?? 0).toBeGreaterThan(field?.y ?? 0);
});

test("in a narrow window the slash menu keeps clear of the window edge", async () => {
  const app = await openDoc("# Narrow\n\nSome text here.\n", { width: 400 });
  await app.waitFor("text:Some text here.");
  await app.press("text:Some text here.", { position: { x: 2, y: 15 } });
  await app.keyboard.press("/");
  await app.waitFor("id:slash-menu");
  expect(app.layout("id:slash-menu")?.x ?? 0).toBeGreaterThanOrEqual(16);
});

test("in a narrow window the emoji menu keeps clear of the window edge", async () => {
  const app = await openDoc("# Narrow\n\nab\n", { width: 400 });
  await app.waitFor("text:ab");
  await app.press("text:ab");
  await app.keyboard.press("end");
  await app.type("label:正文", " :smi");
  await app.waitFor("id:emoji-menu");
  expect(app.layout("id:emoji-menu")?.x ?? 0).toBeGreaterThanOrEqual(16);
});

test("in a wide window the slash menu starts at the caret", async () => {
  const app = await openDoc("# Wide\n\nSome text here.\n");
  await app.waitFor("text:Some text here.");
  await app.press("text:Some text here.", { position: { x: 2, y: 15 } });
  await app.keyboard.press("home");
  await app.keyboard.press("/");
  await app.waitFor("id:slash-menu");
  expectNear(app.layout("id:slash-menu")?.x ?? 0, columnLeft(WEB.width));
});

test("in a narrow English window the find count keeps room for its words", async () => {
  const app = await openEn("../App.tsx", { ...WEB, width: 320, storage: { [DOC_KEY]: "# Narrow\n\nab ab ab ab ab ab ab ab ab ab ab ab\n" } });
  await app.waitFor("id:editor");
  await app.keyboard.press("mod+f");
  await app.type("id:find-query", "ab");
  await app.waitFor("text:12 matches");
  expect(app.layout("id:find-count")?.width ?? 0).toBeGreaterThanOrEqual(96);
});

/** 改已有的公式：选中它，点「编辑源码」。 */
async function editFormula(app: App) {
  await app.waitFor("text:Below the formula.");
  await app.press("label:公式：x^2");
  await app.waitFor("id:atom-bar");
  await app.press("label:编辑源码");
  await app.waitFor("id:atom-prompt");
}

for (const width of [320, 360]) {
  for (const [how, act] of [["inserting", insertFormula], ["editing", editFormula]] as const) {
    test(`in a ${width} wide window the formula editor fits inside the window when ${how}`, async () => {
      const app = await openDoc(lower, { width });
      await act(app);
      const box = app.layout("id:atom-prompt");
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(16);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width - 16);
      expect(app.layout("text:应用")?.clipped).toBe(false);
    });
  }
}
