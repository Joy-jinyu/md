import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

const WEB = { platform: "web" as const, width: 1280, height: 860 };
const BODY = "label:正文";

const openDoc = (doc: string) => open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: doc } });
type App = Awaited<ReturnType<typeof openDoc>>;

async function saved(app: App): Promise<string> {
  await app.setLifecycle("background");
  return app.storage()[DOC_KEY] ?? "";
}

async function typeEach(app: App, text: string) {
  for (const ch of text) await app.type(BODY, ch);
}

test("typing ```mermaid and Enter opens the diagram box, like the slash command", async () => {
  const app = await openDoc("");
  await typeEach(app, "```mermaid");
  await app.keyboard.press("enter");
  await app.waitFor("id:atom-prompt");
  await app.type("label:Mermaid 图", "graph TD");
  await app.press("text:应用");
  await app.waitUntil(() => !app.shows("id:atom-prompt"), { timeout: 3000 });
  await app.waitUntil(() => app.texts().some((s) => s.startsWith("Mermaid 图 · ")), { timeout: 3000 });
  expect(await saved(app)).toBe("```mermaid\ngraph TD\n```\n");
});

test("a fence for another language still makes a code block", async () => {
  const app = await openDoc("");
  await typeEach(app, "```js");
  await app.keyboard.press("enter");
  await typeEach(app, "x");
  expect(app.shows("id:atom-prompt")).toBe(false);
  expect(await saved(app)).toBe("```js\nx\n```\n");
});

test("typing `$tex$` makes inline math", async () => {
  const app = await openDoc("");
  await typeEach(app, "Inline math $E=mc^2$ here");
  expect(await saved(app)).toBe("Inline math $E=mc^2$ here\n");
});

const PRICES = ["$5 and $10", "a$b$", "\\$c$", "$5-$10", "$5/$10", "costs ($5) or ($6)", "原价$5，现价$3"];

test("prices with dollar signs stay text", async () => {
  const app = await openDoc("");
  for (const line of PRICES) {
    await typeEach(app, line);
    await app.keyboard.press("enter");
  }
  expect(app.texts().some((s) => s.includes("\u{fffc}"))).toBe(false);
  const escaped = PRICES.map((line) => line.replaceAll("\\", "\\\\").replaceAll("$", "\\$"));
  expect(await saved(app)).toBe(escaped.join("\n\n") + "\n");
});

test("`$tex$` at the end of a paragraph becomes inline math on Enter", async () => {
  const app = await openDoc("");
  await typeEach(app, "a $x$");
  await app.keyboard.press("enter");
  await typeEach(app, "b");
  expect(await saved(app)).toBe("a $x$\n\nb\n");
});

test("`$tex$` at the end of a list item becomes inline math on Enter", async () => {
  const app = await openDoc("");
  await typeEach(app, "- a $x$");
  await app.keyboard.press("enter");
  await typeEach(app, "b");
  expect(await saved(app)).toBe("- a $x$\n- b\n");
});

test("several characters entered at once after `$tex$` (an input method commit) make inline math", async () => {
  const app = await openDoc("");
  await typeEach(app, "a $x$");
  await app.type(BODY, "是的");
  await app.waitFor("text:a \u{fffc}是的");
  expect(await saved(app)).toBe("a $x$是的\n");
});

test("escaped dollars already in the document stay text when typing after them", async () => {
  const typed = await openDoc("see \\$HOME\\$\n");
  await typed.waitFor("text:see $HOME$");
  await typed.keyboard.press("end");
  await typeEach(typed, " ok");
  expect(await saved(typed)).toBe("see \\$HOME\\$ ok\n");
  const entered = await openDoc("see \\$HOME\\$\n");
  await entered.waitFor("text:see $HOME$");
  await entered.keyboard.press("end");
  await entered.keyboard.press("enter");
  await typeEach(entered, "x");
  expect(await saved(entered)).toBe("see \\$HOME\\$\n\nx\n");
});

test("dollars typed and then deleted or undone do not count for escaped dollars already there", async () => {
  const deleted = await openDoc("see \\$x\\$\n");
  await deleted.waitFor("text:see $x$");
  await deleted.keyboard.press("end");
  for (let i = 0; i < 2; i++) {
    await typeEach(deleted, "$");
    await deleted.wait(100);
    await deleted.keyboard.press("backspace");
    await deleted.wait(100);
  }
  await typeEach(deleted, " ok");
  expect(await saved(deleted)).toBe("see \\$x\\$ ok\n");
  const undone = await openDoc("see \\$x\\$\n");
  await undone.waitFor("text:see $x$");
  await undone.keyboard.press("end");
  await typeEach(undone, "$$");
  await undone.wait(100);
  await undone.keyboard.press("mod+z");
  await undone.waitFor("text:see $x$");
  await typeEach(undone, " ok");
  expect(await saved(undone)).toBe("see \\$x\\$ ok\n");
});

test("an escaped `[^1]:` already at the start of a paragraph does not open the definition box", async () => {
  const app = await openDoc("\\[^1]:\n");
  await app.waitFor("text:[^1]:");
  await app.keyboard.press("end");
  await typeEach(app, " x");
  await app.wait(100);
  expect(app.shows("id:atom-prompt")).toBe(false);
  expect(await saved(app)).toBe("\\[^1]: x\n");
});

test("an escaped `[^1]` already at the start of a paragraph stays text when typing after it", async () => {
  const app = await openDoc("\\[^1]\n");
  await app.waitFor("text:[^1]");
  await app.keyboard.press("end");
  await typeEach(app, " ok");
  expect(app.shows("id:footnote-ref-1")).toBe(false);
  expect(await saved(app)).toBe("\\[^1] ok\n");
});

test("a dollar typed right after inline code that holds a dollar stays text", async () => {
  const app = await openDoc("`x $y`\n");
  await app.waitFor("text:x $y");
  await app.keyboard.press("end");
  await typeEach(app, "$ ok");
  expect(await saved(app)).toBe("`x $y`\\$ ok\n");
});

test("dollars in unfinished link text stay text, and the link still closes", async () => {
  const app = await openDoc("");
  await typeEach(app, "[$a$ b](https://e.com) c");
  expect(await saved(app)).toBe("[\\$a\\$ b](https://e.com) c\n");
});

test("one undo right after inline math takes back only the conversion", async () => {
  const app = await openDoc("keep this\n");
  await app.waitFor("text:keep this");
  await app.keyboard.press("mod+arrowdown");
  await app.keyboard.press("enter");
  await typeEach(app, "a $E=mc^2$ ");
  await app.waitFor("text:a \u{fffc} ");
  await app.wait(100);
  await app.keyboard.press("mod+z");
  await app.waitFor("text:a $E=mc^2$ ");
  // 再打字也不会被重新转掉：这对 `$` 已经用掉了
  await typeEach(app, "b");
  expect(await saved(app)).toBe("keep this\n\na \\$E=mc^2\\$ b\n");
});

test("typing `[^1]` makes a footnote reference, and what follows is not part of it", async () => {
  const app = await openDoc("first\n\n[^1]: The note.\n");
  await app.waitFor("text:[^1]: The note.");
  await app.keyboard.press("mod+arrowup");
  await app.keyboard.press("end");
  await typeEach(app, " here[^1].");
  await app.waitFor("label:脚注 1：The note.");
  expect(await saved(app)).toBe("first here[^1].\n\n[^1]: The note.\n");
});

test("`[^1]` at the start of a paragraph waits for the next character: `: ` there starts a definition in the source box", async () => {
  const app = await openDoc("");
  await typeEach(app, "[^1] starts");
  await app.waitFor("label:脚注 1：没有找到这个脚注的定义");
  await app.keyboard.press("enter");
  await typeEach(app, "[^1]: ");
  await app.waitFor("id:atom-prompt");
  for (const ch of "note") await app.keyboard.press(ch);
  await app.press("text:应用");
  await app.waitUntil(() => !app.shows("id:atom-prompt"), { timeout: 3000 });
  await app.waitFor("label:脚注 1：note");
  expect(await saved(app)).toBe("[^1] starts\n\n[^1]: note\n");
});

test("`[^1]: ` after other text in the paragraph is not a definition", async () => {
  const app = await openDoc("");
  await typeEach(app, "see [^1]: x");
  await app.wait(100);
  expect(app.shows("id:atom-prompt")).toBe(false);
  expect(app.texts()).toContain("see \u{fffc}: x");
});

test("`[^abc]` in prose stays text when there is no such footnote; one with a definition converts", async () => {
  const app = await openDoc("first\n\n[^note]: N.\n");
  await app.waitFor("text:[^note]: N.");
  await app.keyboard.press("mod+arrowup");
  await app.keyboard.press("end");
  await typeEach(app, " use [^abc] to negate, see[^note].");
  await app.waitFor("label:脚注 note：N.");
  expect(app.shows("id:footnote-ref-abc")).toBe(false);
  expect(await saved(app)).toBe("first use \\[^abc] to negate, see[^note].\n\n[^note]: N.\n");
});

test("dollars typed later in the paragraph do not turn escaped dollars earlier in it into math", async () => {
  const app = await openDoc("see \\$HOME\\$\n");
  await app.waitFor("text:see $HOME$");
  await app.keyboard.press("end");
  await typeEach(app, " cost $5-$10");
  for (let i = 0; i < " cost $5-$10".length; i++) await app.keyboard.press("arrowleft");
  await app.wait(100);
  await typeEach(app, "!");
  expect(await saved(app)).toBe("see \\$HOME\\$! cost \\$5-\\$10\n");
});

test("`[^1]` inside unfinished link text stays text", async () => {
  const app = await openDoc("first\n\n[^1]: The note.\n");
  await app.waitFor("text:[^1]: The note.");
  await app.keyboard.press("mod+arrowup");
  await app.keyboard.press("end");
  await typeEach(app, " [see [^1] x");
  await app.wait(100);
  expect(app.shows("id:footnote-ref-1")).toBe(false);
  expect(await saved(app)).toBe("first \\[see \\[^1] x\n\n[^1]: The note.\n");
});

test("a pair of backticks filled by an input method commit still becomes inline code", async () => {
  const app = await openDoc("");
  await typeEach(app, "``");
  await app.keyboard.press("arrowleft");
  await app.wait(100);
  await app.type(BODY, "代码");
  await app.keyboard.press("end");
  await app.wait(100);
  await typeEach(app, " x");
  expect(await saved(app)).toBe("`代码` x\n");
});
