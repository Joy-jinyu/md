import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";

const WEB = { platform: "web" as const, width: 1280, height: 860 };

/** 连着假网关打开一篇（`readOnly` 里的是没有写权限的文件，见 fixtures/gateway-socket.ts），等正文出来。 */
async function openOnGateway(readOnly: string[], lockedLater: string[] = []) {
  const app = await open("./fixtures/gateway-app.tsx", { ...WEB, host: { params: { docs: { "skills/ro.md": "# Locked\n\nbody\n" }, readOnly, lockedLater } } });
  await app.waitFor("text:body");
  return app;
}
type App = Awaited<ReturnType<typeof openOnGateway>>;

const says = (app: App, words: string) => app.texts().some((text) => text.includes(words));

test("a read-only file opens with a notice and cannot be edited, in rich text or source, so nothing fails to save", async () => {
  const app = await openOnGateway(["skills/ro.md"]);
  await app.waitFor("id:read-only-notice");
  expect(says(app, "这是只读文件")).toBe(true);
  // nsh 2026-12-07 nightly 起，测试驱动直接拒绝往不能编辑的输入框里打字
  await expect(app.type("label:正文", "typed")).rejects.toThrow("not editable");
  await app.wait(1200);
  expect(says(app, "typed")).toBe(false);
  expect(says(app, "没能保存")).toBe(false);
  // 焦点在不能改的正文里时 nsh 不把快捷键交给应用（见 RichDocument 的 autoFocus）：先点一下顶栏按钮把焦点移走
  await app.press("id:toggle-sidebar");
  await app.keyboard.press("mod+alt+/");
  await app.waitFor("label:Markdown 源码");
  await app.type("label:Markdown 源码", "typed");
  await app.wait(1200);
  expect(says(app, "typed")).toBe(false);
  expect(says(app, "没能保存")).toBe(false);
  // 查找能用，替换不给
  await app.keyboard.press("mod+alt+f");
  await app.wait(300);
  expect(app.shows("id:find-replacement")).toBe(false);
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-query");
});

test("a file that turns read-only after opening switches to read-only on save, keeping what was typed", async () => {
  const app = await openOnGateway([], ["skills/ro.md"]);
  expect(app.shows("id:read-only-notice")).toBe(false);
  await app.type("label:正文", "typed");
  await app.waitFor("id:read-only-notice");
  await app.waitUntil(() => says(app, "存进了版本历史"));
  expect(says(app, "typed")).toBe(true);
  await expect(app.type("label:正文", "more")).rejects.toThrow("not editable");
  await app.wait(1200);
  expect(says(app, "more")).toBe(false);
  expect(says(app, "typed")).toBe(true);
});

test("a writable file opens without the read-only notice and saves edits", async () => {
  const app = await openOnGateway([]);
  await app.wait(300);
  expect(app.shows("id:read-only-notice")).toBe(false);
  await app.type("label:正文", "typed");
  await app.waitUntil(() => says(app, "已保存"));
  expect(says(app, "typed")).toBe(true);
});
