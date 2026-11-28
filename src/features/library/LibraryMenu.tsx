import { type JSX, signal, Text, View } from "nsh";
import { Menu, MenuItem, MenuSeparator } from "nsh/base";
import { Icon } from "../../ui/icon";
import { libraryMenuItems, libraryPathLookup, type LibraryMenuTarget, type PreparedPath } from "./library-menu";

export function LibraryMenu(props: {
  target: LibraryMenuTarget;
  trigger: JSX.Element;
  open: boolean;
  onOpenChange?: (event: { open: boolean }) => void;
}) {
  const prepared = signal<PreparedPath | undefined>(undefined);
  const preparePath = () => {
    const lookup = libraryPathLookup(props.target);
    if (!lookup) return;
    const pending = lookup();
    prepared.set({ pending });
    void pending.then(
      (path) => { if (prepared()?.pending === pending) prepared.set({ path }); },
      () => {},
    );
  };
  return (
    <Menu
      open={props.open}
      onOpenChange={props.onOpenChange}
      onOpen={preparePath}
      trigger={props.trigger}
      align="end"
      offset={4}
      popupClass="min-w-48 rounded-(--radius) border border-border bg-popover p-1 shadow-lg"
      backdropClass="bg-scrim"
    >
      {libraryMenuItems(props.target, prepared).map((item) =>
        "type" in item ? <MenuSeparator class="my-1 h-px bg-border" /> :
          <MenuItem
            testID={item.testID}
            disabled={item.disabled}
            checked={item.checked}
            role={item.checked === undefined ? undefined : "menuitemradio"}
            indicator={item.checked === undefined ? undefined : item.checked
              ? <Icon name="check" size={14} color="primary" /> : <View class="w-3.5" />}
            onSelect={item.onSelect}
            class="min-h-8 flex-row items-center gap-2 rounded-(--radius-sm) px-2 focus:bg-hover hover:bg-hover disabled:opacity-50"
          >
            <Text class="text-[13px] text-foreground">{item.label}</Text>
          </MenuItem>
      )}
    </Menu>
  );
}
