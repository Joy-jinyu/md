import { TRASH_COMMAND, trashArguments } from "../../../gateway/src/macos";
import { t } from "../../i18n";
import { macLibraryPath, macTrashFolderPath } from "./file-store";

/** 在访达里打开文库中的文件夹，或选中文件。路径先经 macLibraryPath 校验在文库内；`open` 的授权见 nsh.json 的 capabilities.process。 */
export async function revealInFinder(id: string, folder = false): Promise<void> {
  const path = await macLibraryPath(id, folder);
  const { run } = await import("process");
  const result = await run("/usr/bin/open", folder ? [path] : ["-R", path]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || t("没能在访达中显示。", "Could not reveal in Finder."));
}

export async function trashMacLibraryFolder(folder: string): Promise<void> {
  const path = await macTrashFolderPath(folder);
  const { run } = await import("process");
  const result = await run(TRASH_COMMAND, trashArguments(path));
  if (result.code !== 0) throw new Error(result.stderr.trim() || t("没能移到废纸篓。", "Could not move to Trash."));
}
