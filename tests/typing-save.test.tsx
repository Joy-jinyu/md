import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
// 旧版（单篇）的正文键：存进去的那篇启动时原地成为文档库的第一篇
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

// 手动时钟：停手、自动保存都按虚拟时间走，不真等
const openDoc = (doc: string) => open("../App.tsx", { platform: "web", width: 1280, height: 860, clock: {}, storage: { [DOC_KEY]: doc } });
type App = Awaited<ReturnType<typeof openDoc>>;

function clockOf(app: App) {
  if (!app.clock) throw new Error("opened without a manual clock");
  return app.clock;
}

/** 停手够久：统计和自动保存都读过一遍文档（两次按键之间也要隔开，免得算成双击）。 */
const pause = (app: App) => clockOf(app).fastForward(1000);

async function caretAtEnd(app: App, line: string) {
  await app.press(`text:${line}`, { position: { x: 4, y: 15 } });
  await app.keyboard.press("end");
}

/** 一个键一个键地打（`type` 一口气打完，事件送到前修订号已经往前走了几步，只取一块的路径走不到）。 */
async function pressEach(app: App, text: string) {
  for (const ch of text) await app.keyboard.press(ch === " " ? "space" : ch);
}

async function saved(app: App): Promise<string> {
  await app.setLifecycle("background");
  return app.storage()[DOC_KEY] ?? "";
}

test("typing that grows a heading past the next block, Enter, and typing in two blocks without a pause all save every edit", async () => {
  const app = await openDoc("# Head\n\nab\n\nfirst\n\nsecond\n");
  await pause(app);
  await caretAtEnd(app, "Head");
  await app.type("label:正文", " grows past the paragraph below");
  await pause(app);
  await caretAtEnd(app, "Head grows past the paragraph below");
  await app.type("label:正文", " again");
  await pause(app);
  await caretAtEnd(app, "ab");
  await app.type("label:正文", "c");
  await app.keyboard.press("enter");
  await app.type("label:正文", "new");
  await pause(app);
  // 两块之间不停手：用方向键换块（两次点击隔不到 400ms 算双击）
  await caretAtEnd(app, "first");
  await app.type("label:正文", " one");
  await app.keyboard.press("arrowdown");
  await app.keyboard.press("end");
  await app.type("label:正文", " two");
  await pause(app);
  expect(await saved(app)).toBe("# Head grows past the paragraph below again\n\nabc\n\nnew\n\nfirst one\n\nsecond two\n");
});

test("typing over a selection of the same length saves the new letter", async () => {
  const app = await openDoc("first\n\nsecond\n");
  await pause(app);
  await caretAtEnd(app, "second");
  await app.keyboard.press("shift+arrowleft");
  await app.type("label:正文", "D");
  await pause(app);
  expect(await saved(app)).toBe("first\n\nseconD\n");
});

test("typing in one paragraph only, then leaving, saves the typed words", async () => {
  const app = await openDoc("# T\n\nfirst\n\nsecond\n");
  await pause(app);
  await caretAtEnd(app, "second");
  await pressEach(app, " ab");
  await pause(app);
  expect(await saved(app)).toBe("# T\n\nfirst\n\nsecond ab\n");
});

test("typing over a selection that spans paragraphs saves the result", async () => {
  const app = await openDoc("first\n\nmiddle\n\nlast\n");
  await pause(app);
  await app.press("text:first", { position: { x: 4, y: 15 } });
  await app.keyboard.press("home");
  // 选到最后一段末尾：盖掉以后，最后一段原来的起点已经在新文档外面
  await app.keyboard.press("shift+arrowdown");
  await clockOf(app).runFor(50);
  await app.keyboard.press("shift+arrowdown");
  await app.keyboard.press("shift+end");
  await pressEach(app, "xy");
  await pause(app);
  expect(await saved(app)).toBe("xy\n");
});

test("typing key by key in a middle paragraph until it runs past where the next one started saves the words", async () => {
  const app = await openDoc("a\n\nb\n\nc\n");
  await pause(app);
  await caretAtEnd(app, "b");
  await pressEach(app, "xyzw");
  await pause(app);
  expect(await saved(app)).toBe("a\n\nbxyzw\n\nc\n");
});
