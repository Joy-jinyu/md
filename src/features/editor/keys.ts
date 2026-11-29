/** 命令表里的键怎么接到应用上：编辑器里由插件截，编辑器外由 keymap 绑；两条路走同一个出口。 */
import { log } from "../../log";
import { keymap } from "nsh";
import { showWindow } from "../../platform";
import { installAppMenu, runsFromAnyWindow } from "./app-menu";
import { type AppCommand, type CommandContext, COMMANDS, isViewCommand } from "./commands";
import { keyOf } from "./keybindings";
import { focusedWindowMenu } from "./window-menu";

export { once } from "./key-once";

/** 现在有键、但不是纯编辑器命令的那些：要 JS 来处理。键取现在的设置，所以每次现算。 */
const jsCommands = () => COMMANDS.filter((c) => keyOf(c) && !c.rich);

/** 表格快捷键单独交给插件截获，表格外的同一个键可能有原生操作。 */
export const capturedKeys = (inTable = false) => jsCommands()
  .filter((c) => (c.group === "表格") === inTable)
  .map((c) => keyOf(c) as string);

export const commandForKey = (key: string): AppCommand | undefined => jsCommands().find((c) => keyOf(c) === key);

/** ProseMirror 的键名（`Mod-Shift-p`、`Mod--`）换成 keymap 的写法（`mod+shift+p`、`mod+-`）。 */
export function toKeymapName(key: string): string {
  const minus = key.endsWith("--");
  const parts = (minus ? key.slice(0, -2) : key).split("-");
  return [...parts, ...(minus ? ["-"] : [])].map((p) => p.toLowerCase()).join("+");
}

/**
 * 焦点不在所见即所得编辑器里时（源码视图、查找框、页面空白处）也要生效的键。在组件渲染时调用，随组件卸载解绑。macOS 的菜单栏也在这时按现在的键重建。
 * macOS 关窗后窗口只是藏着，这些键照样收得到（无头测试里是这样，真窗口里由菜单栏接，见 platform 的 `setMenuBar`）：先把窗口显示出来再做。
 */
export function bindViewKeys(run: (c: AppCommand) => void, ctx: CommandContext) {
  installAppMenu(run, ctx);
  for (const c of jsCommands().filter(isViewCommand)) {
    try {
      keymap.bind(
        toKeymapName(keyOf(c) as string),
        () => {
          // keymap 不分窗口：独立窗口在前台时交给它登记的命令（它不接的什么也不做），不能作用到主窗口、把主窗口拉到前面
          const local = focusedWindowMenu();
          if (local?.handles(c.id)) return local.run(c);
          if (local && !runsFromAnyWindow(c.id)) return;
          showWindow();
          run(c);
        },
        { when: "always" },
      );
    } catch (e) {
      // 平台不让绑的键（或设置里混进来的坏键名）只丢这一条，不能让整个编辑页渲染不出来
      log.error("shortcut not bound", c.id, keyOf(c), e);
    }
  }
}
