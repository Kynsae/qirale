import { ContextMenuAction } from "./context-menu-action.model";

/**
 * Defines the context menu section type.
 */
export type ContextMenuSection = {
    id: string;
    name: string;
    actions: ContextMenuAction[];
};
