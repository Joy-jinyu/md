/**
 * Mermaid 图的配色和排版：颜色从 theme.json 取（明暗两套），拼成 mermaid.initialize 的设置（`base` 主题 + themeVariables），
 * 由 mermaid.tsx 随每张图发给渲染页。纯函数，不引 nsh。样子见 DESIGN.md「Mermaid 图」。
 */

/** 用到的颜色角色。 */
const ROLES = ["background", "foreground", "muted-foreground", "muted", "border-strong", "primary", "alert-note", "alert-tip", "alert-important", "alert-warning", "alert-caution"] as const;

type Role = (typeof ROLES)[number];

/** 一套配色：都是不透明的 `#rrggbb`（半透明的角色先叠在 `background` 上），mermaid 拿它们再算深浅时不出错。 */
export type Palette = Record<Role, string>;

export interface Palettes {
  light: Palette;
  dark: Palette;
}

/** 和界面一样的字体（系统字体：图是当图片显示的，载不了网页字体）。 */
const FONT = '"PingFang SC", -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';

/** 节点、分组的方框改成圆角（mermaid 的方框默认是直角）。 */
const ROUNDED = ".node rect{rx:6px;ry:6px}.cluster rect{rx:8px;ry:8px}";

type Rgba = [number, number, number, number];

function parseColor(value: string): Rgba | null {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, hex[2] ? parseInt(hex[2], 16) / 255 : 1];
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  return fn ? [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])] : null;
}

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");

/** `top` 叠在不透明的 `base` 上之后的颜色。 */
function over(top: Rgba, base: Rgba): string {
  const mix = (i: number) => top[i] * top[3] + base[i] * (1 - top[3]);
  return `#${hex2(mix(0))}${hex2(mix(1))}${hex2(mix(2))}`;
}

/** 取一个角色的值，`var(--x)` 顺着找（最多几层，防循环）。 */
function lookup(vars: Record<string, unknown>, name: string, depth = 0): string | null {
  const value = vars[name];
  if (typeof value !== "string" || depth > 4) return null;
  const ref = /^var\(--([\w-]+)\)$/.exec(value.trim());
  return ref ? lookup(vars, ref[1], depth + 1) : value.trim();
}

function paletteOf(vars: Record<string, unknown>): Palette | null {
  const bgText = lookup(vars, "background");
  const bg = bgText ? parseColor(bgText) : null;
  if (!bg || bg[3] !== 1) return null;
  const out: Partial<Palette> = {};
  for (const role of ROLES) {
    const text = lookup(vars, role);
    const color = text ? parseColor(text) : null;
    if (!color) return null;
    out[role] = over(color, bg);
  }
  return out as Palette;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** 从 theme.json 的内容读出明暗两套配色；认不出（少了角色、颜色写法不认识）时是 null。深色没写的角色沿用浅色的。 */
export function readPalettes(json: unknown): Palettes | null {
  const vars = isRecord(json) && isRecord(json.cssVars) ? json.cssVars : null;
  if (!vars || !isRecord(vars.light)) return null;
  const light = paletteOf(vars.light);
  const dark = paletteOf({ ...vars.light, ...(isRecord(vars.dark) ? vars.dark : {}) });
  return light && dark ? { light, dark } : null;
}

/** 方框、文字、连线的颜色：节点是 `muted` 的浅底配 `border-strong` 细边，字是 `foreground`，线和箭头是 `muted-foreground`。 */
function boxColors(p: Palette) {
  const box = { fill: p.muted, border: p["border-strong"], text: p.foreground, line: p["muted-foreground"] };
  return {
    background: p.background,
    primaryColor: box.fill,
    primaryBorderColor: box.border,
    primaryTextColor: box.text,
    secondaryColor: box.fill,
    secondaryBorderColor: box.border,
    secondaryTextColor: box.text,
    tertiaryColor: p.background,
    tertiaryBorderColor: box.border,
    tertiaryTextColor: box.text,
    mainBkg: box.fill,
    nodeBorder: box.border,
    nodeTextColor: box.text,
    textColor: box.text,
    titleColor: box.text,
    lineColor: box.line,
    defaultLinkColor: box.line,
    clusterBkg: p.background,
    clusterBorder: box.border,
    edgeLabelBackground: p.background,
  };
}

/** 时序图和饼图：参与者、注释同节点；饼图各块用主色和提示块的五种颜色。 */
function otherColors(p: Palette) {
  const fill = p.muted;
  const border = p["border-strong"];
  const text = p.foreground;
  return {
    actorBkg: fill,
    actorBorder: border,
    actorTextColor: text,
    actorLineColor: border,
    signalColor: p["muted-foreground"],
    signalTextColor: text,
    labelBoxBkgColor: fill,
    labelBoxBorderColor: border,
    labelTextColor: text,
    loopTextColor: text,
    noteBkgColor: fill,
    noteBorderColor: border,
    noteTextColor: text,
    activationBkgColor: fill,
    activationBorderColor: border,
    sequenceNumberColor: p.background,
    pie1: p.primary,
    pie2: p["alert-note"],
    pie3: p["alert-tip"],
    pie4: p["alert-important"],
    pie5: p["alert-warning"],
    pie6: p["alert-caution"],
    pieStrokeColor: p.background,
    pieOuterStrokeColor: border,
    pieTitleTextColor: text,
    pieSectionTextColor: p.background,
    pieLegendTextColor: text,
  };
}

/** 给 mermaid.initialize 的设置（不含安全相关的几项：那些由渲染页自己写死在最后，见 mermaid.tsx）。 */
export function diagramConfig(palettes: Palettes, dark: boolean) {
  const p = dark ? palettes.dark : palettes.light;
  return {
    theme: "base",
    darkMode: dark,
    fontFamily: FONT,
    themeVariables: { ...boxColors(p), ...otherColors(p), darkMode: dark, fontFamily: FONT, fontSize: "14px", dropShadow: "none" },
    themeCSS: ROUNDED,
    flowchart: { padding: 16, nodeSpacing: 40, rankSpacing: 48, diagramPadding: 12 },
    sequence: {
      width: 120,
      height: 44,
      mirrorActors: false,
      messageMargin: 32,
      actorFontFamily: FONT,
      actorFontSize: 14,
      messageFontFamily: FONT,
      messageFontSize: 14,
      noteFontFamily: FONT,
      noteFontSize: 13,
    },
  };
}
