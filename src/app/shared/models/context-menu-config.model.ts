import { ContextMenuSection } from "./context-menu-section.model";

export type ContextMenuConfig = {
    x: number;
    y: number;
    horizontalAlign: "left" | "right";
    sections: ContextMenuSection[];
};
