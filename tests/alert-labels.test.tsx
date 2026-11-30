import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
// 旧版（单篇）的正文键：存进去的那篇启动时原地成为文档库的第一篇
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

const openDoc = (doc: string) => open("../App.tsx", { platform: "web", width: 1280, height: 760, storage: { [DOC_KEY]: doc } });
type App = Awaited<ReturnType<typeof openDoc>>;

/** 标签上沿到提示块正文上沿的距离：标签跟着提示块走时它不变。 */
const labelOffset = (app: App) => (app.layout("id:editor >> text:inside the note")?.y ?? 0) - (app.layout("id:alert-label")?.y ?? 0);

test("typing new lines above a callout keeps its label on the callout", async () => {
  const app = await openDoc("First line\n\n> [!NOTE]\n> inside the note\n");
  await app.waitUntil(() => app.count("id:alert-label") === 1);
  const offset = labelOffset(app);
  await app.press("text:First line", { position: { x: 4, y: 15 } });
  await app.keyboard.press("end");
  for (const key of ["enter", "a", "enter", "b", "enter", "c"]) {
    await app.keyboard.press(key);
    await app.wait(100);
  }
  await app.waitFor("text:c");
  expect(app.count("id:alert-label")).toBe(1);
  expect(Math.abs(labelOffset(app) - offset)).toBeLessThan(2);
});

test("deleting the text before a callout keeps its label on the callout", async () => {
  const app = await openDoc("Some words before\n\nMore words\n\n> [!WARNING]\n> inside the note\n");
  await app.waitUntil(() => app.count("id:alert-label") === 1);
  const offset = labelOffset(app);
  await app.press("text:More words", { position: { x: 4, y: 15 } });
  await app.keyboard.press("end");
  for (let i = 0; i < 4; i++) {
    await app.keyboard.press("backspace");
    await app.wait(100);
  }
  await app.waitFor("text:More w");
  expect(app.count("id:alert-label")).toBe(1);
  expect(Math.abs(labelOffset(app) - offset)).toBeLessThan(2);
});

test("a callout made from the slash menu gets its label", async () => {
  const app = await openDoc("First line\n\n> [!NOTE]\n> inside the note\n\nLast line\n");
  await app.waitUntil(() => app.count("id:alert-label") === 1);
  await app.press("text:Last line", { position: { x: 4, y: 15 } });
  await app.keyboard.press("end");
  await app.keyboard.press("enter");
  for (const key of ["/", "t", "s"]) {
    await app.keyboard.press(key);
    await app.wait(100);
  }
  await app.waitFor("id:slash-menu");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.count("id:alert-label") === 2);
});

test("turning a callout back into text takes its label away", async () => {
  const app = await openDoc("First line\n\n> [!NOTE]\n> inside the note\n");
  await app.waitUntil(() => app.count("id:alert-label") === 1);
  await app.press("text:inside the note", { position: { x: 4, y: 15 } });
  await app.keyboard.press("home");
  await app.keyboard.press("backspace");
  await app.waitUntil(() => app.count("id:alert-label") === 0);
});

test("undoing a long paste above a callout, with the caret below it, keeps its label on the callout", async () => {
  const app = await openDoc("Top line\n\n> [!NOTE]\n> inside the note\n\nBottom line\n");
  await app.waitUntil(() => app.count("id:alert-label") === 1);
  const offset = labelOffset(app);
  await app.press("text:Top line", { position: { x: 4, y: 15 } });
  await app.keyboard.press("end");
  await app.paste("id:editor", { text: Array.from({ length: 40 }, (_, i) => `Pasted paragraph ${i} ${"words ".repeat(20)}`).join("\n\n") });
  await app.waitUntil(() => app.texts().some((s) => s.startsWith("Pasted paragraph 39")));
  await app.wait(500);
  await app.press("text:Bottom line", { position: { x: 4, y: 15 } });
  await app.wait(100);
  await app.keyboard.press("mod+z");
  await app.wait(100);
  expect(app.count("id:alert-label")).toBe(1);
  expect(Math.abs(labelOffset(app) - offset)).toBeLessThan(2);
});
