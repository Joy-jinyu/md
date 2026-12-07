import { TRASH_COMMAND, trashArguments } from "../../../gateway/src/macos";
import { t } from "../../i18n";
import { macLibraryLinkPath, macLibraryPath, macTrashFolderPath } from "./file-store";

/** 在访达里显示文库中的文件或文件夹（在上一级里选中它）。路径先经 macLibraryPath 校验（文库内，或文库外文档按 checkOutsidePath）；`open` 的授权见 nsh.json 的 capabilities.process。 */
export async function revealInFinder(id: string, folder = false): Promise<void> {
  await revealPath(await macLibraryPath(id, folder));
}

/** 选中文库里的链接本身，让用户在访达里看它指向哪里。 */
export async function revealLibraryLink(path: string): Promise<void> {
  await revealPath(await macLibraryLinkPath(path));
}

async function revealPath(path: string): Promise<void> {
  const { run } = await import("process");
  const result = await run("/usr/bin/open", ["-R", path]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || t("没能在访达中显示。", "Could not reveal in Finder."));
}

export async function trashMacLibraryFolder(folder: string): Promise<void> {
  const path = await macTrashFolderPath(folder);
  const { run } = await import("process");
  const result = await run(TRASH_COMMAND, trashArguments(path));
  if (result.code !== 0) throw new Error(result.stderr.trim() || t("没能移到废纸篓。", "Could not move to Trash."));
}
