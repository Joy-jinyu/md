/** 独立窗口登记给菜单栏的命令（app-menu.ts 读）。单独成文件：DocumentWindow 被 commands.ts 引用，直接引 app-menu 会绕成循环引用。 */
import { cleanup, signal } from "nsh";
import { focusedWindow, type WindowRef } from "nsh/desktop";
import type { AppCommand, CommandContext } from "./commands";

/** 独立窗口登记的菜单：`handles` 里的命令用它的上下文、在它里面跑。 */
export interface WindowMenu {
  ctx: CommandContext;
  handles: (id: string) => boolean;
  run: (c: AppCommand) => void;
}

/** 按窗口 id 记的登记（响应式）。 */
export const windowMenus = signal<ReadonlyMap<string, WindowMenu>>(new Map());

/** 独立窗口渲染时调：它获得焦点时菜单栏换成它的；窗口卸掉时撤销。 */
export function registerWindowMenu(window: WindowRef, menu: WindowMenu) {
  windowMenus.set(new Map([...windowMenus(), [window.id, menu]]));
  cleanup(() => windowMenus.set(new Map([...windowMenus()].filter(([, m]) => m !== menu))));
}

/** 现在在前台的独立窗口登记的菜单；主窗口在前台、或应用不在前台时是 undefined（响应式）。 */
export function focusedWindowMenu(): WindowMenu | undefined {
  const focused = focusedWindow();
  return focused ? windowMenus().get(focused.id) : undefined;
}
