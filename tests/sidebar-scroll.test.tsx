import { expect, test } from "nsh/test";
import { open } from "./fixtures/chinese-open";
import { LAST_OPENED_KEY } from "../src/store/library";
import { seedLibrary } from "./fixtures/library";

const WEB = { platform: "web" as const, width: 1280, height: 600 };
const DOCS = Array.from({ length: 30 }, (_, i) => ({ id: `d${i}`, name: `Doc ${i}`, text: `# Doc ${i}\n\nbody ${i}\n`, updatedAt: 100 - i }));

test("picking a document further down keeps the document list where it was scrolled", async () => {
  const app = await open("../App.tsx", { ...WEB, storage: { ...seedLibrary(DOCS), [LAST_OPENED_KEY]: "d0" } });
  await app.waitFor("text:body 0");
  await app.press("id:toggle-sidebar");
  await app.waitFor("id:documents");
  await app.scroll("id:doc-d5", 1100);
  await app.wait(100);
  const before = app.layout("id:doc-d20");
  expect(before !== null && !before.clipped).toBe(true);
  await app.press("id:doc-d20");
  await app.waitFor("text:body 20");
  await app.wait(100);
  const after = app.layout("id:doc-d20");
  expect(after?.y).toBe(before?.y);
});
