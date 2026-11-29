import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
import { memoryFs } from "./fixtures/memory-fs";

const ALPHA = "# Alpha\n\noriginal\n";
const BETA = "# Beta\n\nother document\n";
const WINDOW = "document:Beta.md";
const MAC = { platform: "macos" as const, width: 1280, height: 860 };

async function openSecondDocument() {
  const disk = memoryFs({ "Alpha.md": ALPHA, "Beta.md": BETA });
  const app = await open("../App.tsx", { ...MAC, modules: disk.modules });
  await app.waitFor("text:original");
  await app.press("id:toggle-sidebar");
  await app.rightClick("id:doc-Beta.md");
  await app.chooseMenuItem("在新窗口打开");
  await app.waitUntil(() => app.windowIds().includes(WINDOW));
  return { app, disk };
}

test("editing and closing a new window saves its own document while the main document stays open", async () => {
  const { app, disk } = await openSecondDocument();
  await app.rightClick("id:doc-Beta.md");
  await app.chooseMenuItem("在新窗口打开");
  expect(app.windowIds()).toEqual(["main", WINDOW]);

  await app.type("label:Markdown 源码", "\nsecond window");
  await app.window(WINDOW).pressClose();
  await app.waitUntil(() => !app.windowIds().includes(WINDOW));
  expect(disk.library()["Alpha.md"]).toBe(ALPHA);
  expect(disk.library()["Beta.md"]).toContain("second window");
  expect(app.windowIds()).toEqual(["main"]);
  expect(app.shows("text:original")).toBe(true);
});

test("a conflicting write leaves the new window open with its draft and does not replace newer disk content", async () => {
  const { app, disk } = await openSecondDocument();
  await app.type("label:Markdown 源码", "\nmy separate draft");
  const external = "# Beta\n\nexternal edit\n";
  disk.put("Beta.md", external);
  await app.window(WINDOW).pressClose();
  await app.waitFor("id:document-window-save-problem");
  expect(app.windowIds()).toEqual(["main", WINDOW]);
  expect(disk.library()["Beta.md"]).toBe(external);
  expect(app.value("label:Markdown 源码")).toContain("my separate draft");
  await app.quitRequest();
  expect(app.quit()).toBe(true);

  const reopened = await open("../App.tsx", { ...MAC, storage: app.storage(), modules: disk.modules });
  await reopened.waitFor("id:toggle-sidebar");
  await reopened.press("id:toggle-sidebar");
  await reopened.rightClick("id:doc-Beta.md");
  await reopened.chooseMenuItem("版本历史…");
  await reopened.waitFor("id:history-preview");
  expect(reopened.texts().some((text) => text.includes("my separate draft"))).toBe(true);
  expect(disk.library()["Beta.md"]).toBe(external);
});

test("reopening a window after the document was saved elsewhere loads the new text when the window has no edits", async () => {
  const { app, disk } = await openSecondDocument();
  const saved = "# Beta\n\nsaved in the main window\n";
  disk.put("Beta.md", saved);
  await app.rightClick("id:doc-Beta.md");
  await app.chooseMenuItem("在新窗口打开");
  await app.waitUntil(() => app.value("label:Markdown 源码") === saved);
  expect(app.shows("text:已载入别处保存的最新内容")).toBe(true);

  await app.type("label:Markdown 源码", "then the window");
  await app.window(WINDOW).pressClose();
  await app.waitUntil(() => !app.windowIds().includes(WINDOW));
  expect(disk.library()["Beta.md"]).toContain("saved in the main window");
  expect(disk.library()["Beta.md"]).toContain("then the window");
});

test("undo right after a reload does not bring back the window's old text", async () => {
  const { app, disk } = await openSecondDocument();
  const saved = "# Beta\n\nsaved in the main window\n";
  disk.put("Beta.md", saved);
  await app.rightClick("id:doc-Beta.md");
  await app.chooseMenuItem("在新窗口打开");
  await app.waitUntil(() => app.value("label:Markdown 源码") === saved);

  await app.keyboard.press("mod+z");
  await app.wait(1200);
  expect(app.value("label:Markdown 源码")).toBe(saved);
  expect(disk.library()["Beta.md"]).toBe(saved);
});

test("a reload keeps the keyboard in the find field instead of moving typing into the document", async () => {
  const { app, disk } = await openSecondDocument();
  await app.keyboard.press("mod+f");
  await app.type("id:find-query", "other");
  const saved = "# Beta\n\nanother save\n";
  disk.put("Beta.md", saved);
  await app.rightClick("id:doc-Beta.md");
  await app.chooseMenuItem("在新窗口打开");
  await app.waitUntil(() => app.value("label:Markdown 源码") === saved);

  await app.keyboard.press("x");
  await app.wait(1200);
  expect(app.value("id:find-query")).toBe("otherx");
  expect(app.value("label:Markdown 源码")).toBe(saved);
  expect(disk.library()["Beta.md"]).toBe(saved);
});

test("reopening a window whose file was removed elsewhere warns and keeps the text", async () => {
  const { app, disk } = await openSecondDocument();
  const path = [...disk.files.keys()].find((key) => key.endsWith("/Beta.md"));
  if (path) disk.files.delete(path);
  await app.rightClick("id:doc-Beta.md");
  await app.chooseMenuItem("在新窗口打开");
  await app.waitFor("id:document-window-save-problem");
  expect(app.windowIds()).toContain(WINDOW);
  expect(app.value("label:Markdown 源码")).toContain("other document");
});

test("the main window names another Pairdown window when that window changed the open document", async () => {
  const { app } = await openSecondDocument();
  await app.press("id:doc-Beta.md");
  await app.waitFor("text:other document");
  await app.rightClick("id:doc-Beta.md");
  await app.chooseMenuItem("在新窗口打开");
  await app.type("label:Markdown 源码", "\nfrom the window");
  await app.press("id:document-window-save");
  await app.waitFor("text:已保存");
  await app.setLifecycle("inactive");
  await app.setLifecycle("active");
  await app.waitFor("text:这篇在本应用的另一个窗口里改过，已载入最新的内容。");
});
