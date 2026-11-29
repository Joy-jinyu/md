import { expect, open, test } from "nsh/test";
import { LEGACY_DOC_KEY as DOC_KEY } from "../src/store/kv";

const WEB = { platform: "web" as const, width: 1280, height: 860 };

async function openWeb() {
  const app = await open("../App.tsx", { ...WEB, storage: { [DOC_KEY]: "# Alpha\n\nfirst doc\n" } });
  await app.waitFor("text:first doc");
  return app;
}
type App = Awaited<ReturnType<typeof openWeb>>;

async function search(app: App, query: string) {
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:palette");
  await app.type("label:Command", query);
  await app.wait(100);
}

/** 屏幕上这几条按出现的先后。 */
const order = (app: App, labels: string[]) => app.texts().filter((text) => labels.includes(text));

test("in the palette a command named exactly what was typed comes first: Dark then Enter keeps the dark appearance", async () => {
  const app = await openWeb();
  await app.setColorScheme("dark");
  await app.waitFor("label:Switch to light appearance");
  await search(app, "Dark");
  expect(order(app, ["Dark", "Toggle Light / Dark Appearance"])).toEqual(["Dark", "Toggle Light / Dark Appearance"]);
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:palette"), { timeout: 3000 });
  await app.wait(100);
  expect(app.shows("label:Switch to light appearance")).toBe(true);
});

test("in the palette a command whose title starts with the query comes before one that only has it as a keyword", async () => {
  const app = await openWeb();
  await search(app, "export");
  expect(order(app, ["Export as HTML…", "Save As…"])).toEqual(["Export as HTML…", "Save As…"]);
});

test("after reordering, Down then Enter runs the second-ranked command", async () => {
  const app = await openWeb();
  await app.setColorScheme("dark");
  await app.waitFor("label:Switch to light appearance");
  await search(app, "Dark");
  await app.keyboard.press("down");
  await app.wait(100);
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:palette"), { timeout: 3000 });
  await app.wait(100);
  expect(app.shows("label:Switch to dark appearance")).toBe(true);
});

test("the palette closed by opening quick open comes back with an empty search", async () => {
  const app = await openWeb();
  await search(app, "Dark");
  await app.keyboard.press("mod+shift+o");
  await app.waitFor("id:quick-open");
  await app.waitUntil(() => !app.shows("id:palette"), { timeout: 3000 });
  await app.wait(100);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:quick-open"), { timeout: 3000 });
  await app.wait(100);
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:palette");
  expect(app.value("label:Command")).toBe("");
  expect(app.shows("id:palette >> text:Heading 1")).toBe(true);
});

test("the palette still finds commands by keyword when no title has the query", async () => {
  const app = await openWeb();
  await search(app, "download");
  expect(app.shows("id:palette >> text:Save As…")).toBe(true);
});

test("typing a title with its ellipsis still finds that command", async () => {
  const app = await openWeb();
  await search(app, "Save As…");
  expect(app.shows("id:palette >> text:Save As…")).toBe(true);
});

for (const [first, firstId, second, secondId] of [
  ["mod+shift+p", "id:palette", "mod+shift+o", "id:quick-open"],
  ["mod+shift+o", "id:quick-open", "mod+shift+p", "id:palette"],
]) {
  test(`opening ${secondId} over ${firstId} replaces it, and one Esc closes everything`, async () => {
    const app = await openWeb();
    await app.keyboard.press(first);
    await app.waitFor(firstId);
    await app.wait(100);
    await app.keyboard.press(second);
    await app.waitFor(secondId);
    await app.waitUntil(() => !app.shows(firstId), { timeout: 3000 });
    await app.wait(100);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows(secondId), { timeout: 3000 });
    await app.wait(100);
    expect(app.shows(firstId)).toBe(false);
  });
}
