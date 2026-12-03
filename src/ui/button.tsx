/** 按钮：M1 只有顶栏和链接输入用到，两种外观、一种尺寸。看起来怎样全在这里，功能代码只传 variant。 */
import { Text, View, type ViewRef } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Icon, type IconName } from "./icon";

/**
 * primary：一组里唯一的默认操作（回车对应的那个）。ghost：顶栏、弹层里的安静操作。
 * outline：页面里单独放着、要让人看出能点的操作（设置页的「复制到文库」）。danger：outline 的样子、`destructive` 字，删掉或关掉一样东西。
 */
export type ButtonVariant = "primary" | "ghost" | "outline" | "danger";

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  /** 读屏名，默认就是 label。 */
  accessibilityLabel?: string;
  disabled?: boolean;
  /** ghost 专用：这一项正开着（粗体已加、大纲已展开），字变成 primary 色。 */
  active?: boolean;
  activeIcon?: IconName;
  testID?: string;
  /** 加在字上的类（格式条的 B 要粗、I 要斜）；颜色仍由 variant / active 决定。 */
  labelClass?: string;
  /** 出现时拿到键盘焦点（同 Input 的 autoFocus）：对话框打开时把焦点从正文里拿过来。 */
  autoFocus?: boolean;
  onPress?: () => void;
}

/**
 * 小号按钮（28 高）：洗色悬停、按下缩到 0.97（180ms 软落定）、键盘焦点环在边框外，不能按时 45% 不透明。
 * 内容包在一层不变的 View 里：nsh nightly 2026-12-02（#4009）起，基础 Button 的直接子项一增减，页面上有两个以上子项的按钮的字都不显示了，切回去也不恢复。
 * 别把 View 拆掉；其他在基础 Button 里放 `If` 的地方同此。
 */
export function Button(props: ButtonProps) {
  const v = () => props.variant ?? "ghost";
  return (
    <BaseButton
      testID={props.testID}
      ref={(node: ViewRef) => props.autoFocus && node.focus()}
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class="min-h-7 flex-row items-center justify-center gap-1 rounded-(--radius) px-3 transition duration-180 ease-settle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
      classList={{
        "active:scale-[0.97] motion-reduce:active:scale-100": !props.disabled,
        "opacity-45": !!props.disabled,
        "bg-primary": v() === "primary",
        "hover:opacity-90": v() === "primary" && !props.disabled,
        "hover:bg-hover active:bg-pressed": v() !== "primary" && !props.disabled,
        "border border-input bg-background": v() === "outline" || v() === "danger",
      }}
    >
      <View class="flex-row items-center gap-1">
        <If when={props.active ? props.activeIcon : undefined}>{(name) => <Icon name={name()} size={12} color="primary" />}</If>
        <Text
          style={{ numberOfLines: 1 }}
          class={`text-xs font-medium ${props.labelClass ?? ""}`}
          classList={{
            "text-primary-foreground": v() === "primary",
            "text-foreground": (v() === "ghost" || v() === "outline") && !props.active,
            "text-primary": (v() === "ghost" || v() === "outline") && !!props.active,
            "text-destructive": v() === "danger",
          }}
        >
          {props.label}
        </Text>
      </View>
    </BaseButton>
  );
}
