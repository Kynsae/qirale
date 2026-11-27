import type { Signal } from "@angular/core";
import type { AppIconName } from "../../constants/app-icons.data";

type ContextMenuActionBase = {
    id: string;
    label: string;
    shortcut?: string[];
    icon?: AppIconName;
};

export type ContextMenuAction =
    | (ContextMenuActionBase & {
          type?: "action";
          action: () => void;
      })
    | (ContextMenuActionBase & {
          type: "toggle";
          active: Signal<boolean>;
          toggle: () => void;
      });
