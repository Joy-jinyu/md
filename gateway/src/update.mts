/** 有页面握手时检查后台网关的运行版本；装好新版后由 launchd 换进程。 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isOrigin } from "./auth.mts";
import { describeError } from "./errors.mts";

const VERSION = /^[0-9a-f]{7,64}$/;

const text = (path: string) => readFile(path, "utf8").then((s) => s.trim(), () => "");

/** GitHub 的「用户/仓库」写法：拼进下载地址前先过它。 */
export const isRepo = (s: string): boolean => /^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(s);

/** 安装时记下的：从哪个站点装的（`site`，也是网关放行的页面来源）、从哪个仓库更新（`repo`），以及要不要自动更新。写法不对的值当没有。 */
export async function readInstall(root: string): Promise<{ site?: string; repo?: string; autoUpdate: boolean }> {
  let config: { site?: unknown; repo?: unknown; autoUpdate?: unknown } = {};
  try {
    config = JSON.parse((await text(join(root, "config.json"))) || "{}") as typeof config;
  } catch (e) {
    // 配置坏了也要能起来（不然 launchd 反复拉起又崩）：当作没记站点，启动时会提示
    console.error(`config.json 读不了：${describeError(e)}`);
  }
  const site = typeof config.site === "string" && isOrigin(config.site) ? config.site : undefined;
  const repo = typeof config.repo === "string" && isRepo(config.repo) ? config.repo : undefined;
  return { site, repo, autoUpdate: config.autoUpdate !== false };
}

export async function installedGatewayVersion(root: string): Promise<string | undefined> {
  const version = await text(join(root, "version"));
  return VERSION.test(version) ? version : undefined;
}

type UpdateOptions = {
  runningVersion?: string;
  log: (message: string) => void;
  restart: () => Promise<void>;
  fetchLatest?: typeof fetch;
  install?: (site: string, repo: string) => Promise<void>;
};

/** 握手触发检查，同时打开多个页面共用一次下载。运行版本在启动时记下，下载不改变它。 */
export function autoUpdater(root: string, { runningVersion, log, restart, fetchLatest = fetch, install }: UpdateOptions): () => void {
  let checking = false;
  const download = install ?? ((site, repo) => new Promise<void>((done, fail) => {
    execFile("sh", [join(root, "gateway", "install.sh"), "fetch"], {
      env: { ...process.env, PAIRDOWN_HOME: root, PAIRDOWN_SITE: site, PAIRDOWN_REPO: repo },
    }, (error) => error ? fail(error) : done());
  }));

  const check = async () => {
    const { site, repo, autoUpdate } = await readInstall(root);
    if (!autoUpdate) return;
    if (!site || !repo) return log("没法自动更新：配置里没有站点或源码仓库（pairdown config site <地址>、pairdown config repo <用户/仓库>）");
    const response = await fetchLatest(`${site}/gateway.version`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    const latest = response.ok ? (await response.text()).trim() : "";
    if (!VERSION.test(latest) || latest === runningVersion) return;
    if (await installedGatewayVersion(root) !== latest) {
      log(`有新版 ${latest.slice(0, 7)}，后台下载`);
      await download(site, repo);
    }
    if (await installedGatewayVersion(root) !== latest) throw new Error("下载完成，但安装版本与站点版本不一致");
    log("新版已安装，完成当前请求后重启");
    await restart();
  };

  return () => {
    if (checking) return;
    checking = true;
    void check().catch((error) => log(`检查更新没成功：${describeError(error)}`)).finally(() => { checking = false; });
  };
}
