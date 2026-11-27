import { ContextMenuSection } from "./context-menu-section.model";

export type ContextMenuConfig = {
    x: number;
    y: number;
    align: "left" | "right";
    sections: ContextMenuSection[];
};
