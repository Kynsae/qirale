import { NgComponentOutlet } from "@angular/common";
import { Component, inject } from "@angular/core";
import { ContextMenuManager } from "../../../core/services/context-menu-manager";

/**
 * Defines the context menu host class.
 */
@Component({
    selector: "app-context-menu-host",
    imports: [NgComponentOutlet],
    templateUrl: "./context-menu-host.html",
    styleUrl: "./context-menu-host.scss"
})
export class ContextMenuHost {
    private readonly contextMenuManager = inject(ContextMenuManager);
    protected readonly menus = this.contextMenuManager.stack;
}
