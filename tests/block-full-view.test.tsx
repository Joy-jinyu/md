import { expect, test } from "nsh/test";
import { jsonViewSource } from "../src/features/editor/json-view-source";
import { open } from "./fixtures/chinese-open";
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

const WEB = { platform: "web" as const, width: 1280, height: 860 };
const CODE = "```python\nprint(1)\nx = 2\n```\n\n尾段。\n";
const FLOW = "```mermaid\nflowchart TD\n  A[开始] --> B{判断}\n```\n\n尾段。\n";
// 无头运行里没有网页引擎，图画不出来：没有网页视图时图块显示原因和源码，全屏里也一样
const NO_WEBVIEW = { nsh: { "WebView.available": () => false } };

type App = Awaited<ReturnType<typeof open>>;

async function saved(app: App): Promise<string> {
  await app.setLifecycle("background");
  return app.storage()[DOC_KEY] ?? "";
}

const hasText = (app: App, text: string) => app.texts().some((t) => t.includes(text));

test("a code block opens in full screen with its code and a copy button, and the close button closes it", async () => {
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: CODE } });
  await app.waitFor("id:code-tools");
  await app.press("label:全屏查看代码");
  await app.waitFor("id:full-view");
  expect(app.texts()).toContain("代码 · python");
  expect(hasText(app, "print(1)\nx = 2")).toBe(true);
  await app.press("id:full-view-copy");
  await app.waitFor("text:已复制");
  expect(app.clipboard()).toBe("print(1)\nx = 2");
  await app.press("label:关闭全屏");
  await app.waitUntil(() => !app.shows("id:full-view"));
  expect(await saved(app)).toBe(CODE);
});

test("Esc closes the full-screen code view and leaves the document as it was", async () => {
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: CODE } });
  await app.waitFor("id:code-tools");
  await app.press("label:全屏查看代码");
  await app.waitFor("id:full-view");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:full-view"));
  expect(await saved(app)).toBe(CODE);
});

test("a selected Mermaid diagram offers full screen, which shows the diagram's state and source and closes with Esc", async () => {
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: FLOW }, modules: NO_WEBVIEW });
  await app.waitFor("id:diagram-error");
  await app.press("id:diagram-error");
  await app.waitFor("id:atom-bar");
  await app.press("label:全屏查看图");
  await app.waitFor("id:full-view");
  await app.waitFor("id:full-view >> text:Mermaid 图 · 没能渲染");
  expect(app.shows("id:full-view >> text:Mermaid 图")).toBe(true);
  expect(app.shows("id:full-view >> text:画不了 Mermaid 图：这里没有网页视图")).toBe(true);
  expect(app.shows("id:full-view >> text:flowchart TD\n  A[开始] --> B{判断}")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:full-view"));
  expect(await saved(app)).toBe(FLOW);
});

test("a selected formula has no full-screen button", async () => {
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: "# M\n\n$$\nx^2\n$$\n" } });
  await app.press("text:x^2");
  await app.waitFor("id:atom-bar");
  expect(app.shows("label:全屏查看图")).toBe(false);
});

const JSON_CODE = '{\n  "needle": {\n    "nested": "needle"\n  }\n}';

test("folding a JSON block makes room in the document and keeps the source intact", async () => {
  const markdown = `\`\`\`json\n${JSON_CODE}\n\`\`\`\n\n尾段。\n`;
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: markdown } });
  await app.waitFor("id:code-fold");
  const expandedY = app.layout("text:尾段。")!.y;
  await app.press("id:code-fold");
  await app.waitFor("id:code-unfold");
  await app.waitUntil(() => app.layout("text:尾段。")!.y < expandedY);
  await app.press("text:尾段。");
  await app.waitUntil(() => !app.shows("id:code-tools"));
  await app.press("id:code-unfold");
  await app.waitUntil(() => app.layout("text:尾段。")!.y === expandedY);
  expect(await saved(app)).toBe(markdown);
});

test("the full-screen JSON viewer finds keys and values and copies the original compact source", async () => {
  const code = '{"needle":{"nested":"needle"}}';
  const markdown = `\`\`\`json\n${code}\n\`\`\`\n`;
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: markdown } });
  await app.waitFor("id:code-tools");
  expect(app.shows("id:code-fold")).toBe(false);
  await app.press("id:code-full-screen");
  await app.waitFor("id:json-view-editor");
  await app.press("label:全部折叠");
  await app.waitFor("text:⋯");
  await app.type("id:json-view-search", "needle");
  await app.waitFor("text:2 项匹配");
  await app.submit("id:json-view-search");
  await app.waitFor("text:1 / 2");
  await app.press("label:下一个 JSON 匹配项");
  await app.waitFor("text:2 / 2");
  await app.waitUntil(() => !app.shows("text:⋯"));
  await app.press("label:上一个 JSON 匹配项");
  await app.waitFor("text:1 / 2");
  await app.press("id:full-view-copy");
  await app.waitFor("text:已复制");
  expect(app.clipboard()).toBe(code);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:full-view"));
});

test("invalid JSON stays visible and searchable as source", async () => {
  const code = '{"partial": }';
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: `\`\`\`json\n${code}\n\`\`\`\n` } });
  await app.waitFor("id:code-full-screen");
  await app.press("id:code-full-screen");
  await app.waitFor("text:JSON 格式无效，正在显示原文。");
  await app.type("id:json-view-search", "partial");
  await app.waitFor("text:1 项匹配");
});

test("the JSON viewer preserves source tokens and determines fold ranges for objects and arrays", () => {
  const { text, folds, valid } = jsonViewSource('{"n":9007199254740993,"n":[{"bracket":"}"}],"empty":[ ]}');
  expect(valid).toBe(true);
  expect(text).toBe([
    "{",
    '  "n": 9007199254740993,',
    '  "n": [',
    "    {",
    '      "bracket": "}"',
    "    }",
    "  ],",
    '  "empty": []',
    "}",
  ].join("\n"));
  expect(folds).toEqual([
    { startLine: 0, endLine: 8 },
    { startLine: 2, endLine: 6 },
    { startLine: 3, endLine: 5 },
  ]);
});
