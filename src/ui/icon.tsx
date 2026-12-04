/** 线条图标：Lucide（nsh-icon-lucide，只有用到的图标进产物）。功能代码只用这里的名字，不直接引图标库。 */
import { Icon as NshIcon } from "nsh-icon";
import {
  ArrowDownFromLine, ArrowLeftFromLine, ArrowRightFromLine, ArrowUpDown, ArrowUpFromLine,
  Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Code, Copy, Download, Ellipsis,
  FileSearch, FileText, Folder, FolderOpen, Globe, HardDrive, Heading1, Heading2, Heading3, Heading4,
  Heading5, Heading6, Image, Keyboard, Link2, List, ListOrdered, ListTodo, ListX, Maximize, Moon,
  PanelLeft, PanelRightClose, Pilcrow, Plug, Plus, Quote, RefreshCw, RotateCcw, Search, SeparatorHorizontal,
  Settings, Sigma, Sun, Superscript, Table, TableOfContents, Trash2, Workflow, X,
} from "nsh-icon-lucide";

const ICONS = {
  sun: Sun,
  moon: Moon,
  /** 左边带一栏的面板：侧栏（文档、大纲）。 */
  sidebar: PanelLeft,
  folderOpen: FolderOpen,
  download: Download,
  settings: Settings,
  close: X,
  plus: Plus,
  /** 两个转圈的箭头：同步（顶栏窄的时候同步入口只剩它）。 */
  refresh: RefreshCw,
  /** 一上一下两个箭头：切换排序。 */
  arrowUpDown: ArrowUpDown,
  /** 横着的三个点：一行的更多操作。 */
  ellipsis: Ellipsis,
  /** 两张叠着的纸：复制。 */
  copy: Copy,
  /** 对勾：复制成了。 */
  check: Check,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  chevronDown: ChevronDown,
  /** 设置的分类：快捷键、存储、本机网关、图床。 */
  keyboard: Keyboard,
  hardDrive: HardDrive,
  plug: Plug,
  image: Image,
  /** 地球：设置的「语言」。 */
  globe: Globe,
  /** 逆时针的箭头：恢复默认。 */
  rotateCcw: RotateCcw,
  fileSearch: FileSearch,
  code: Code,
  list: List,
  search: Search,
  folder: Folder,
  file: FileText,
  tableRowAbove: ArrowUpFromLine,
  tableRowBelow: ArrowDownFromLine,
  tableColumnLeft: ArrowLeftFromLine,
  tableColumnRight: ArrowRightFromLine,
  tableRowDelete: ListX,
  tableColumnDelete: PanelRightClose,
  trash: Trash2,
  heading1: Heading1,
  heading2: Heading2,
  heading3: Heading3,
  heading4: Heading4,
  heading5: Heading5,
  heading6: Heading6,
  callout: CircleAlert,
  listOrdered: ListOrdered,
  listTodo: ListTodo,
  quote: Quote,
  table: Table,
  rule: SeparatorHorizontal,
  link: Link2,
  mathBlock: Sigma,
  mathInline: Superscript,
  diagram: Workflow,
  toc: TableOfContents,
  paragraph: Pilcrow,
  maximize: Maximize,
} as const;

export type IconName = keyof typeof ICONS;

/** 图标能用的颜色角色（theme.json 里的名字，跟着明暗变）。 */
const ICON_COLORS = {
  strong: "text-strong",
  "muted-foreground": "text-muted-foreground",
  primary: "text-primary",
  "primary-foreground": "text-primary-foreground",
} as const;

/** 图标，默认 `strong` 色。只是装饰，读屏不读它（不给 label）：按钮自己要有名字。 */
export function Icon(props: { name: IconName; size?: number; color?: keyof typeof ICON_COLORS }) {
  return (
    <NshIcon
      icon={ICONS[props.name]}
      size={props.size ?? 16}
      class={`${ICON_COLORS[props.color ?? "strong"]} pointer-events-none`}
    />
  );
}
