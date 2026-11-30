import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
// 旧版（单篇）的正文键：存进去的那篇启动时原地成为文档库的第一篇
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

// 手动时钟：按键间隔和停手按虚拟时间走，不真等
const openDoc = (doc: string) => open("../App.tsx", { platform: "web", width: 1280, height: 760, clock: {}, storage: { [DOC_KEY]: doc } });
type App = Awaited<ReturnType<typeof openDoc>>;

function clockOf(app: App) {
  if (!app.clock) throw new Error("opened without a manual clock");
  return app.clock;
}

/** 标签上沿到提示块正文上沿的距离：标签跟着提示块走时它不变。 */
const labelOffset = (app: App) => (app.layout("id:editor >> text:inside the note")?.y ?? 0) - (app.layout("id:alert-label")?.y ?? 0);

/** 依次按这些键；不要连着放两个一样的（同一命令 40ms 内连按两次只算一次），每按一次驱动都要等应用安静，按得越少测得越快。 */
async function keys(app: App, names: string[]) {
  for (const key of names) await app.keyboard.press(key);
}

async function caretAtEnd(app: App, line: string) {
  await app.press(`text:${line}`, { position: { x: 4, y: 15 } });
  await app.keyboard.press("end");
}

test("a callout's label follows it as lines are added and deleted above, before typing pauses; a slash-menu callout gets one", async () => {
  const app = await openDoc("Some words before\n\nFirst line\n\n> [!NOTE]\n> inside the note\n\nLast line\n");
  await clockOf(app).fastForward(500);
  expect(app.count("id:alert-label")).toBe(1);
  const offset = labelOffset(app);
  // 停手（300ms）以前就量：这时标签靠平移，还没整篇重找
  await caretAtEnd(app, "First line");
  await keys(app, ["enter"]);
  await app.type("label:正文", "a new line");
  expect(Math.abs(labelOffset(app) - offset)).toBeLessThan(2);
  await clockOf(app).fastForward(500);
  await caretAtEnd(app, "Some words before");
  await keys(app, ["shift+home", "backspace"]);
  expect(app.count("id:alert-label")).toBe(1);
  expect(Math.abs(labelOffset(app) - offset)).toBeLessThan(2);
  await clockOf(app).fastForward(500);
  await caretAtEnd(app, "Last line");
  await keys(app, ["enter"]);
  await app.type("label:正文", "/ts");
  expect(app.shows("id:slash-menu")).toBe(true);
  await keys(app, ["enter"]);
  await clockOf(app).fastForward(500);
  expect(app.count("id:alert-label")).toBe(2);
});

test("turning a callout back into text takes its label away", async () => {
  const app = await openDoc("First line\n\n> [!NOTE]\n> inside the note\n");
  await clockOf(app).fastForward(500);
  expect(app.count("id:alert-label")).toBe(1);
  await app.press("text:inside the note", { position: { x: 4, y: 15 } });
  await keys(app, ["home", "backspace"]);
  await clockOf(app).fastForward(500);
  expect(app.count("id:alert-label")).toBe(0);
});

test("undoing a long paste above a callout, with the caret below it, keeps its label on the callout", async () => {
  const app = await openDoc("Top line\n\n> [!NOTE]\n> inside the note\n\nBottom line\n");
  await clockOf(app).fastForward(500);
  const offset = labelOffset(app);
  await caretAtEnd(app, "Top line");
  await app.paste("id:editor", { text: Array.from({ length: 40 }, (_, i) => `Pasted paragraph ${i} ${"words ".repeat(20)}`).join("\n\n") });
  await clockOf(app).fastForward(500);
  await caretAtEnd(app, "Bottom line");
  await clockOf(app).fastForward(100);
  await keys(app, ["mod+z"]);
  expect(app.count("id:alert-label")).toBe(1);
  expect(Math.abs(labelOffset(app) - offset)).toBeLessThan(2);
});
