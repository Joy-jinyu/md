/** 菜单和 keymap 对同一下按键各报一次时的去重。单独成文件：DocumentWindow 也要用，从 keys.ts 引会绕成循环引用。 */
import type { AppCommand } from "./commands";

/**
 * 同一次按键两条路都报上来时只算一次（按命令和时间去重）。
 * web host 实测不会重复（编辑器有焦点时 keymap 收不到 Cmd 组合键）；macOS host 没法验证，留着这道保险。
 * 40ms 比系统最快的按键重复间隔短，不会吞掉连按。
 */
const SAME_KEY_WINDOW = 40;

export function once(run: (c: AppCommand) => void): (c: AppCommand) => void {
  let lastId = "";
  let lastAt = 0;
  return (c) => {
    const now = Date.now();
    if (c.id === lastId && now - lastAt < SAME_KEY_WINDOW) return;
    lastId = c.id;
    lastAt = now;
    run(c);
  };
}
