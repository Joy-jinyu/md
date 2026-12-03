import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
import { memoryFs } from "./fixtures/memory-fs";
import { captureAiSelection, replaceAiSelection } from "../src/features/ai/selection";
import { loadMarkdown } from "../src/features/editor/convert";
import { topBlocks } from "../src/features/editor/outline";
import { AI_PROVIDER_KEY } from "../src/store/ai-provider";

const mac = { platform: "macos" as const, width: 1280, height: 860 };

async function palette(app: Awaited<ReturnType<typeof open>>, query: string) {
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:palette");
  await app.type("id:palette", query);
  await app.keyboard.press("enter");
}

test("AI Edit teaches the workflow on a built-in example without a model configuration", async () => {
  const disk = memoryFs({});
  const app = await open("../App.tsx", { ...mac, modules: disk.modules });
  await app.waitFor("id:editor");
  await palette(app, "AI 编辑");
  await app.waitFor("id:ai-edit");
  await app.press("label:试用示例");
  await app.press("label:生成预览");
  await app.waitFor("id:ai-suggestion");
  expect(app.texts().some((text) => text.includes("负责人待确认"))).toBe(true);
  await app.press("label:应用到示例");
  await app.press("label:撤销示例改动");
  expect(app.texts().some((text) => text.includes("截图谁来做还没定"))).toBe(true);
  await app.press("label:AI 编辑指南");
  await app.waitFor("id:ai-guide");
  expect(app.requests().filter((request) => request.method === "POST")).toEqual([]);
});

test("AI Edit changes only the selected paragraph and Undo restores exact Markdown", async () => {
  const original = "# Plan\r\n\r\n\r\nPlease finish the release notes soon.\r\n\r\n\r\nFootnote stays[^x].\r\n\r\n[^x]: unchanged\r\n";
  const expected = original.replace("Please finish the release notes soon.", "Finish the release notes.");
  const disk = memoryFs({ "Plan.md": original });
  const app = await open("../App.tsx", {
    ...mac,
    modules: disk.modules,
    storage: {
      [AI_PROVIDER_KEY]: JSON.stringify({ kind: "openai", baseUrl: "https://models.example.com/v1", apiKey: "fake", model: "fixture" }),
    },
    network: {
      "POST https://models.example.com/v1/chat/completions": { status: 200, body: JSON.stringify({ choices: [{ message: { content: "Finish the release notes." } }] }) },
    },
  });
  await app.waitFor("text:Please finish the release notes soon.");
  await app.press("text:Please finish the release notes soon.");
  await palette(app, "选中当前行");
  await palette(app, "精简");
  await app.waitFor("id:ai-send-scope");
  await app.press("label:生成预览");
  await app.waitFor("text:Finish the release notes.");
  const requests = app.requests().filter((request) => request.method === "POST");
  expect(requests.map((request) => request.url)).toEqual(["https://models.example.com/v1/chat/completions"]);
  const body = JSON.parse(requests[0].body ?? "{}");
  expect(Object.keys(body).sort()).toEqual(["messages", "model"]);
  expect(body.model).toBe("fixture");
  expect(body.messages.map((message: { role: string }) => message.role)).toEqual(["system", "user"]);
  expect(body.messages[0].content).toContain("Make it more concise");
  expect(body.messages[1].content).toBe("Please finish the release notes soon.");
  await app.press("label:替换选区");
  await app.waitFor("id:editor >> text:Finish the release notes.");
  await app.wait(1150);
  expect(disk.library()["Plan.md"]).toBe(expected);
  await app.keyboard.press("mod+z");
  await app.waitFor("id:editor >> text:Please finish the release notes soon.");
  await app.wait(1150);
  expect(disk.library()["Plan.md"]).toBe(original);
});

test("typing right after undoing an AI replacement keeps the restored paragraph's original Markdown", async () => {
  const original = "# Plan\n\nPlease finish 2 * 3 release notes soon.\n\nKeep this.\n";
  const disk = memoryFs({ "Plan.md": original });
  const app = await open("../App.tsx", {
    ...mac,
    modules: disk.modules,
    storage: {
      [AI_PROVIDER_KEY]: JSON.stringify({ kind: "openai", baseUrl: "https://models.example.com/v1", apiKey: "fake", model: "fixture" }),
    },
    network: {
      "POST https://models.example.com/v1/chat/completions": { status: 200, body: JSON.stringify({ choices: [{ message: { content: "Finish the release notes." } }] }) },
    },
  });
  await app.waitFor("text:Please finish 2 * 3 release notes soon.");
  await app.press("text:Please finish 2 * 3 release notes soon.");
  await palette(app, "选中当前行");
  await palette(app, "精简");
  await app.waitFor("id:ai-send-scope");
  await app.press("label:生成预览");
  await app.waitFor("text:Finish the release notes.");
  await app.press("label:替换选区");
  await app.waitFor("id:editor >> text:Finish the release notes.");
  await app.wait(1150);
  await app.keyboard.press("mod+z");
  await app.waitFor("id:editor >> text:Please finish 2 * 3 release notes soon.");
  // 撤销后在自动保存（800ms）之前接着打字：保存时文档已和撤销那一刻不同
  await app.press("text:Keep this.");
  await app.keyboard.press("z");
  await app.wait(1150);
  expect(disk.library()["Plan.md"]).toBe("# Plan\n\nPlease finish 2 * 3 release notes soon.\n\nKeep this.z\n");
});

test("a stale AI preview does not replace a file changed elsewhere", async () => {
  const disk = memoryFs({ "Plan.md": "Please finish the notes.\n" });
  const app = await open("../App.tsx", {
    ...mac,
    modules: disk.modules,
    storage: {
      [AI_PROVIDER_KEY]: JSON.stringify({ kind: "openai", baseUrl: "https://models.example.com/v1", apiKey: "fake", model: "fixture" }),
    },
    network: {
      "POST https://models.example.com/v1/chat/completions": { status: 200, body: JSON.stringify({ choices: [{ message: { content: "Finish the notes." } }] }) },
    },
  });
  await app.waitFor("text:Please finish the notes.");
  await app.press("text:Please finish the notes.");
  await palette(app, "选中当前行");
  await app.press("id:bar-ai-edit");
  await app.waitFor("id:ai-send-scope");
  await app.press("label:生成预览");
  await app.waitFor("id:ai-suggestion");
  disk.put("Plan.md", "Notes are already finished.\n");
  await app.press("label:替换选区");
  await app.waitFor("id:editor >> text:Notes are already finished.");
  await app.waitFor("text:原文已变动。请重新选择文字，再生成预览。");
  expect(disk.library()["Plan.md"]).toBe("Notes are already finished.\n");
});

test("partial rewrites and task lists preserve surrounding Markdown exactly", () => {
  const markdown = "\uFEFF# Notes\r\n\r\n\r\nPlease finish the notes.\r\n\r\n\r\n<!-- preserve this -->\r\n";
  const { json } = loadMarkdown(markdown);
  const paragraph = topBlocks(json)[1];
  const first = paragraph.pos + 1;
  const last = paragraph.pos + paragraph.size - 1;
  const partial = captureAiSelection(markdown, json, first + 7, last)!;
  expect(partial.text).toBe("finish the notes.");
  expect(replaceAiSelection(partial, "review the notes.", false)).toBe(markdown.replace("finish the notes.", "review the notes."));
  expect(replaceAiSelection(partial, "- [ ] Finish the notes.", true)).toBe(null);
  const whole = captureAiSelection(markdown, json, first, last)!;
  expect(replaceAiSelection(whole, "- [ ] Finish the notes.", true)).toBe(null);
  const withTail = markdown.replace("<!-- preserve this -->", "This paragraph stays.");
  const safeWhole = captureAiSelection(withTail, loadMarkdown(withTail).json, first, last)!;
  expect(replaceAiSelection(safeWhole, "- [ ] Finish the notes.", true)).toBe(withTail.replace("Please finish the notes.", "- [ ] Finish the notes."));
  expect(replaceAiSelection(whole, "# New Heading", false)).toBe(null);
});

test("AI Edit can apply an Anthropic task list as an editable Markdown checklist", async () => {
  const original = "Finish the release notes by Friday.\n";
  const disk = memoryFs({ "Plan.md": original });
  const app = await open("../App.tsx", {
    ...mac,
    modules: disk.modules,
    storage: {
      [AI_PROVIDER_KEY]: JSON.stringify({ kind: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKey: "fake", model: "fixture" }),
    },
    network: {
      "POST https://api.anthropic.com/v1/messages": { status: 200, body: JSON.stringify({ content: [{ type: "text", text: "- [ ] Finish the release notes by Friday" }] }) },
    },
  });
  await app.waitFor("text:Finish the release notes by Friday.");
  await app.press("text:Finish the release notes by Friday.");
  await palette(app, "选中当前行");
  await palette(app, "提取待办");
  await app.waitFor("id:ai-send-scope");
  await app.press("label:生成预览");
  await app.waitFor("id:ai-suggestion");
  const [request] = app.requests().filter((entry) => entry.method === "POST");
  expect(request.headers["x-api-key"]).toBe("fake");
  const body = JSON.parse(request.body ?? "{}");
  expect(body.messages).toEqual([{ role: "user", content: original.trim() }]);
  expect(body.system).toContain("Extract explicit actions");
  await app.press("label:替换选区");
  await app.waitFor("id:editor >> text:Finish the release notes by Friday");
  await app.wait(1150);
  expect(disk.library()["Plan.md"]).toBe("- [ ] Finish the release notes by Friday\n");
});
