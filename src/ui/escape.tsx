import { keymap } from "nsh";

/**
 * 挂着的时候 Esc 调 `onEscape`（关查找条、对话框、设置页，收起输入框）。绑定跟着组件挂上和卸下，不显示时不占 Esc。
 * 走应用级 keymap、不靠输入框自己的 onKeyDown 或 Dialog 的 closeOnEscape：焦点在输入框里时第一下 Esc 只让它失焦（2026-11-25 web host 实测），
 * macOS 从菜单打开时焦点还在编辑器里，第一下 Esc 被编辑器接走（2026-11-25 用户实测）。最新挂上的先跑。
 */
export function EscapeCloses(props: { onEscape: () => void }) {
  keymap.bind("escape", props.onEscape, { when: "always" });
  return null;
}
