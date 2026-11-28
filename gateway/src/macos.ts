export const TRASH_COMMAND = "/usr/bin/osascript";

// 通过系统 API 移到废纸篓，macOS 14 也可用。路径作为参数传入脚本。
const TRASH_SCRIPT = `
ObjC.import("Foundation");
function run(argv) {
  const error = Ref();
  const url = $.NSURL.fileURLWithPath(argv[0]);
  if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, error)) {
    throw Error(ObjC.unwrap(error[0].localizedDescription));
  }
}
`;

export const trashArguments = (path: string): string[] => ["-l", "JavaScript", "-e", TRASH_SCRIPT, "--", path];
