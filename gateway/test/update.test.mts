import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { PROTOCOL_VERSION } from "../src/protocol.ts";
import { autoUpdater } from "../src/update.mts";
import { rawClient, resultOf, setup, TEST_SITE, until } from "./helpers.mts";

test("打开 Web 检查运行版本，已有新版时等写入完成，再重启并断开两个页面", { timeout: 5000 }, async (t) => {
  const runningVersion = "111aaaa";
  const latest = "222bbbb";
  let check: (() => void) | undefined;
  const { library, gateway, outside, dir, port, connect } = await setup(t, {
    buildVersion: runningVersion,
    onHello: () => check?.(),
  });
  await writeFile(join(outside, "config.json"), JSON.stringify({ site: TEST_SITE, repo: "test/pairdown" }));
  await writeFile(join(outside, "version"), runningVersion);
  let checks = 0;
  let downloads = 0;
  let restart: Promise<void> | undefined;
  let releaseLatest!: (value: Response) => void;
  const latestResponse = new Promise<Response>((resolve) => { releaseLatest = resolve; });
  check = autoUpdater(outside, {
    runningVersion,
    log: () => {},
    restart: () => (restart = gateway.restartForUpdate()),
    fetchLatest: async (url) => {
      checks++;
      assert.equal(url, `${TEST_SITE}/gateway.version`);
      return latestResponse;
    },
    install: async () => {
      downloads++;
      await writeFile(join(outside, "version"), latest);
    },
  });

  const a = await connect();
  const b = rawClient(t, port, TEST_SITE);
  const hello = resultOf<{ buildVersion: string }>(await b.request("hello", { version: PROTOCOL_VERSION }));
  assert.equal(hello.buildVersion, runningVersion);

  const create = library.create.bind(library);
  let writing = false;
  let releaseWrite!: () => void;
  const holdWrite = new Promise<void>((resolve) => { releaseWrite = resolve; });
  library.create = async (...args) => {
    writing = true;
    await holdWrite;
    return create(...args);
  };
  const writingReply = a.request("create", { path: "test.md", text: "# Saved" });
  await until(() => writing ? true : undefined);
  releaseLatest(new Response(latest));
  try {
    await until(() => restart ? true : undefined);
    assert.equal(checks, 1);
    assert.equal(downloads, 1);
    assert.equal(a.ws.readyState, a.ws.OPEN);
    assert.equal(b.ws.readyState, b.ws.OPEN);
    const unhandled = await b.request("create", { path: "later.md", text: "must retry" });
    assert.equal(!unhandled.ok && unhandled.error.code, "restarting");
    const opening = rawClient(t, port, TEST_SITE);
    assert.equal(await opening.closed, 1012);
  } finally {
    releaseWrite();
  }
  assert.equal((await writingReply).ok, true);
  assert.deepEqual(await Promise.all([a.closed, b.closed]), [1012, 1012]);
  await restart;
  assert.deepEqual((await library.read("test.md")).text, "# Saved");
  assert.equal(library.root, dir);
});

test("发现磁盘已安装新版时直接切换，禁用自动更新时保留当前版本", async (t) => {
  const { outside } = await setup(t);
  const latest = "222bbbb";
  const config = (autoUpdate: boolean) => writeFile(join(outside, "config.json"), JSON.stringify({
    site: TEST_SITE, repo: "test/pairdown", autoUpdate,
  }));
  await writeFile(join(outside, "version"), latest);
  await config(false);
  let fetches = 0;
  let restarts = 0;
  const check = autoUpdater(outside, {
    runningVersion: "111aaaa",
    log: () => {},
    fetchLatest: async () => { fetches++; return new Response(latest); },
    install: async () => assert.fail("已经安装了站点版本，不应重复下载"),
    restart: async () => { restarts++; },
  });
  check();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(fetches, 0);
  assert.equal(restarts, 0);
  await config(true);
  check();
  await until(() => restarts === 1 ? true : undefined);
  assert.equal(fetches, 1);
});
