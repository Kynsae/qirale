import type { Signal } from "@angular/core";
import type { AppIconName } from "../../constants/app-icons.data";

/**
 * Defines the context menu action base type.
 */
type ContextMenuActionBase = {
    id: string;
    label: string;
    shortcut?: string[];
    icon?: AppIconName;
};

/**
 * Defines the context menu action type.
 */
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
