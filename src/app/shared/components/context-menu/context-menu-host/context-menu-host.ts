import { NgComponentOutlet } from "@angular/common";
import { Component, inject } from "@angular/core";
import { ContextMenuManager } from "../../../../core/services/context-menu-manager";

@Component({
    selector: "app-context-menu-host",
    imports: [NgComponentOutlet],
    templateUrl: "./context-menu-host.html"
})
export class ContextMenuHost {
    private readonly contextMenuManager = inject(ContextMenuManager);
    protected readonly menu = this.contextMenuManager.state;
}
