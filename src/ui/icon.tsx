/** 线条图标，功能代码只使用这里的名字。 */
import { Canvas, Path2D, token } from "nsh";
import { ICON_PATHS } from "./icon-paths";

export type IconName = keyof typeof ICON_PATHS;

const paths = Object.fromEntries(
  Object.entries(ICON_PATHS).map(([name, data]) => [name, data.map((path) => new Path2D(path))]),
) as Record<IconName, Path2D[]>;

/** 图标可用的色彩角色，跟随主题。 */
type IconColor = "strong" | "muted-foreground" | "primary" | "primary-foreground";

/** 装饰图标，读屏名称由外层控件提供。 */
export function Icon(props: { name: IconName; size?: number; color?: IconColor }) {
  const size = () => props.size ?? 16;
  return (
    <Canvas
      accessible={false}
      style={{ width: size(), height: size(), pointerEvents: "none" }}
      draw={(cx) => {
        cx.scale(size() / 24, size() / 24);
        cx.strokeStyle = String(token(props.color ?? "strong"));
        cx.lineWidth = 2;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        for (const path of paths[props.name]) cx.stroke(path);
      }}
    />
  );
}
