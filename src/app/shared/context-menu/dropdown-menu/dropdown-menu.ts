import { Component, inject, input } from "@angular/core";
import { ContextMenuRef } from "../../../core/services/context-menu-manager";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";

export interface DropdownMenuOption {
    key: string;
    label: string;
}

export interface DropdownMenuResult {
    selectedKey: string | null;
}

@Component({
    imports: [BaseContextMenu],
    selector: "app-dropdown-menu",
    styleUrl: "./dropdown-menu.scss",
    templateUrl: "./dropdown-menu.html"
})
export class DropdownMenu {
    private readonly menuRef = inject<ContextMenuRef<DropdownMenuResult>>(ContextMenuRef);

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();
    public readonly options = input<readonly DropdownMenuOption[]>([]);
    public readonly selectedKey = input<string | null | undefined>(undefined);
    public readonly maxHeight = input(240);
    public readonly showNoneOption = input(true);

    protected select(key: string | null): void {
        this.menuRef.close({ selectedKey: key });
    }
}
