import { ContextMenuAction } from "./context-menu-action.model";

export type ContextMenuSection = {
    id: string;
    name: string;
    actions: ContextMenuAction[];
};
