import { Component, inject, input, signal } from "@angular/core";
import { ContextMenuAction } from "../../../core/models/context-menu/context-menu-action.model";
import { ContextMenuSection } from "../../../core/models/context-menu/context-menu-section.model";
import {
    ContextMenuHorizontalAlignment,
    ContextMenuManager,
    ContextMenuRef,
    ContextMenuVerticalAlignment
} from "../../../core/services/context-menu-manager";
import { SatellitePositionStore } from "../../../features/map-view/state/satellite-position.store";
import { SVGViewer } from "../../components/icon/svg-viewer";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import {
    DropdownMenu,
    type DropdownMenuOption,
    type DropdownMenuResult
} from "../dropdown-menu/dropdown-menu";

const ORBIT_SCOPE_OPTIONS: readonly DropdownMenuOption[] = [
    { key: "selected", label: "SELECTED" },
    { key: "all", label: "ALL" }
];

/**
 * Defines the map layers menu class.
 */
@Component({
    selector: "app-map-layers-menu",
    imports: [BaseContextMenu, SVGViewer],
    templateUrl: "./map-layers-menu.html",
    styleUrl: "./map-layers-menu.scss"
})
export class MapLayersMenu {
    private readonly menuRef = inject<ContextMenuRef>(ContextMenuRef);
    private readonly contextMenuManager = inject(ContextMenuManager);
    private readonly satellitePositions = inject(SatellitePositionStore);
    protected readonly orbitScope = this.satellitePositions.orbitDisplayMode;

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();
    public readonly sections = input.required<ContextMenuSection[]>();

    protected readonly orbitDropdownOpen = signal(false);

    /**
     * Handles menu click events.
     */
    protected onMenuClick(action: ContextMenuAction, event: MouseEvent): void {
        if (action.id === "orbits") {
            void this.openOrbitScopeMenu(event);
            return;
        }

        if (action.type === "toggle") {
            action.toggle();
            return;
        }

        this.menuRef.close();
        action.action();
    }

    /**
     * Opens the orbit scope dropdown.
     */
    private async openOrbitScopeMenu(event: MouseEvent): Promise<void> {
        if (this.orbitDropdownOpen()) return;

        const trigger = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.orbitDropdownOpen.set(true);

        try {
            const result = await this.contextMenuManager.show<DropdownMenuResult, DropdownMenu>(
                DropdownMenu,
                trigger.right,
                trigger.bottom,
                {
                    vertical: ContextMenuVerticalAlignment.BOTTOM,
                    horizontal: ContextMenuHorizontalAlignment.RIGHT
                },
                {
                    inputs: {
                        options: ORBIT_SCOPE_OPTIONS,
                        selectedKey: this.orbitScope(),
                        showNoneOption: false
                    },
                    verticalGapPx: 0
                }
            );

            if (result?.selectedKey === "selected" || result?.selectedKey === "all") {
                this.satellitePositions.setOrbitDisplayMode(result.selectedKey);
            }
        } finally {
            this.orbitDropdownOpen.set(false);
        }
    }
}
