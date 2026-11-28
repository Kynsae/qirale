import { Component, inject, input } from "@angular/core";
import { ContextMenuAction } from "../../../../core/models/context-menu/context-menu-action.model";
import { ContextMenuSection } from "../../../../core/models/context-menu/context-menu-section.model";
import { ContextMenuRef } from "../../../../core/services/context-menu-manager";
import { SVGViewer } from "../../icon/svg-viewer";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";

@Component({
    selector: "app-map-layers-menu",
    imports: [BaseContextMenu, SVGViewer],
    templateUrl: "./map-layers-menu.html",
    styleUrl: "./map-layers-menu.scss"
})
export class MapLayersMenu {
    private readonly menuRef = inject<ContextMenuRef>(ContextMenuRef);

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();
    public readonly align = input.required<"left" | "right">();
    public readonly sections = input.required<ContextMenuSection[]>();

    protected onMenuClick(action: ContextMenuAction): void {
        if (action.type === "toggle") {
            action.toggle();
            return;
        }

        this.menuRef.close();
        action.action();
    }
}
