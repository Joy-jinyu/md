/** 命令面板（Cmd+Shift+P）：所有现在能用的命令，加上最近的几篇文档、跳到某个标题。 */
import { computed, signal, Text, untracked, View } from "nsh";
import { Command, type CommandItem, Dialog } from "nsh/base";
import { t } from "../../i18n";
import { allDocs, currentDocId, displayName } from "../../store/library";
import { requestLibrary } from "../library/requests";
import { type AppCommand, available, type CommandContext, commandGroupLabel, COMMANDS } from "./commands";
import { keyOf } from "./keybindings";
import { toKeymapName } from "./keys";
import type { HeadingEntry } from "./outline";
import { registerTransient } from "./ui-state";

const HEADING_PREFIX = "heading:";
const DOC_PREFIX = "doc:";
/** 「最近文档」列几篇：再多就该用快速打开（Cmd+Shift+O）去找了。 */
const RECENT_DOCS = 5;

function recentDocs(): CommandItem[] {
  const recent = allDocs()
    .filter((d) => d.id !== currentDocId())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, RECENT_DOCS);
  return recent.map((d) => ({ id: `${DOC_PREFIX}${d.id}`, label: displayName(d) || t("未命名", "Untitled"), keywords: [d.name], group: t("最近文档", "Recent documents") }));
}

function items(ctx: CommandContext, headings: HeadingEntry[]): CommandItem[] {
  const commands = COMMANDS.filter((c) => c.id !== "view.palette" && available(c, ctx)).map((c) => ({
    id: c.id,
    label: c.label,
    keywords: c.keywords,
    group: commandGroupLabel(c.group),
    shortcut: keyOf(c) ? toKeymapName(keyOf(c) as string) : null,
  }));
  const jumps = headings.map((h, i) => ({ id: `${HEADING_PREFIX}${i}`, label: h.text || t("（空标题）", "(Empty heading)"), group: t("标题", "Heading") }));
  return [...commands, ...recentDocs(), ...jumps];
}

/** `q` 在 `label` 里某处（不是开头）出现，且前一个字不是字母或数字。 */
function startsAWord(label: string, q: string): boolean {
  for (let i = label.indexOf(q, 1); i > 0; i = label.indexOf(q, i + 1)) {
    if (!/[\p{L}\p{N}]/u.test(label[i - 1])) return true;
  }
  return false;
}

/** 一条命令和输入的字中得多好：档越小越靠前；都不中是 null。 */
function matchOf(item: CommandItem, q: string): number | null {
  const label = item.label.toLowerCase();
  if (label === q || label.replace(/(…|\.\.\.)$/, "") === q) return 0;
  if (label.startsWith(q)) return 1;
  if (startsAWord(label, q)) return 2;
  if (label.includes(q)) return 3;
  return (item.keywords ?? []).some((k) => k.toLowerCase().includes(q)) ? 4 : null;
}

/**
 * 输入了字时怎么排：标题就是它 → 标题以它开头 → 标题里某个词以它开头 → 标题里有 → 关键词里有，同档按原来的顺序；列哪些和 Command 自带的筛选一样（标题或关键词里有）。
 * 同组的还挨在一起（Command 只给相邻的同组条目一个组名），组按组里最靠前那条排。
 */
function rankItems(list: CommandItem[], query: string): CommandItem[] {
  const q = query.toLowerCase();
  if (q === "") return list;
  const ranked = list
    .flatMap((item, index) => {
      const tier = matchOf(item, q);
      return tier === null ? [] : [{ item, index, tier }];
    })
    .sort((a, b) => a.tier - b.tier || a.index - b.index);
  const groups = new Map<string, CommandItem[]>();
  for (const { item } of ranked) {
    const key = item.group ?? "";
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].flat();
}

/**
 * `headings` 在面板打开时取一次。关面板的每条路都走 `close`：先关，下一轮再执行选中的命令或者把焦点还回去。
 * 不等 Dialog 的 onClose：测试宿主里它不来（2026-11-24 实测）。
 */
export function CommandPalette(props: {
  ctx: CommandContext;
  headings: () => HeadingEntry[];
  run: (c: AppCommand) => void;
  onJump: (h: HeadingEntry) => void;
  onClose: () => void;
}) {
  const open = props.ctx.ui.paletteOpen;
  const query = signal("");
  const close = (then: () => void = props.onClose) => {
    if (!open()) return;
    open.set(false);
    query.set("");
    setTimeout(then, 0);
  };
  registerTransient(open, () => {
    const was = open();
    if (was) {
      open.set(false);
      query.set("");
    }
    return was;
  });
  let headings: HeadingEntry[] = [];
  const all = computed(() => {
    if (!open()) return [];
    headings = untracked(props.headings);
    return items(props.ctx, headings);
  });
  const select = (id: string) => {
    if (id.startsWith(DOC_PREFIX)) {
      close(() => requestLibrary({ kind: "open", id: id.slice(DOC_PREFIX.length) }));
    } else if (id.startsWith(HEADING_PREFIX)) {
      const h = headings[Number(id.slice(HEADING_PREFIX.length))];
      close(() => h && props.onJump(h));
    } else {
      const c = COMMANDS.find((x) => x.id === id);
      close(() => c && props.run(c));
    }
  };
  return (
    <Dialog
      testID="palette"
      open={open()}
      animation="fade"
      accessibilityLabel={t("命令面板", "Command Palette")}
      closeOnEscape
      closeOnBackdropPress
      onOpenChange={({ open: next }) => !next && close()}
      backdropClass="bg-scrim"
      class="mx-auto mt-24 w-full max-w-[520px] px-4"
    >
      <View class="overflow-hidden rounded-(--radius) border border-border bg-popover">
        <Command
          items={rankItems(all(), query())}
          query={query()}
          onQueryChange={({ query: next }) => query.set(next)}
          filterable={false}
          autoFocus
          placeholder={t("输入命令或标题…", "Type a command or heading…")}
          accessibilityLabel={t("命令", "Command")}
          onSelect={({ id }) => select(id)}
          onCancel={() => close()}
          searchBarClass="border-b border-border px-3"
          searchClass="h-10 text-[14px] text-foreground placeholder:text-faint"
          listClass="max-h-[360px] p-1"
          itemClass="h-[30px] flex-row items-center justify-between rounded-(--radius-sm) px-2 hover:bg-hover focus:bg-hover"
          groupClass="px-2 pb-1 pt-2 text-[11px] text-faint"
          separatorClass="my-1 h-px bg-border"
          // 快捷键没法靠右：宿主把 renderItem 包在按内容定宽的盒子里，撑不满整行（web host 2026-11-24 实测）
          renderItem={(entry) => (
            <View class="flex-row items-center gap-3">
              <Text class="text-[13px] text-popover-foreground">{entry.label}</Text>
              <If when={entry.shortcutLabel}>{(label) => <Text class="text-[11px] text-faint">{label()}</Text>}</If>
            </View>
          )}
          empty={<Text class="px-3 py-4 text-xs text-faint">{t("没有匹配的命令", "No matching commands")}</Text>}
        />
      </View>
    </Dialog>
  );
}
