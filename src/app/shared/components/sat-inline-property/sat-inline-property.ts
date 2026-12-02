import { Component, inject, input } from "@angular/core";
import { MenuItem } from "../../../features/sat-panel/sat-panel";
import { TooltipAlignment, TooltipManager } from "../../../core/services/tooltip-manager";

/**
 * Defines the sat inline property class.
 */
@Component({
    imports: [],
    selector: "app-sat-inline-property",
    styleUrl: "./sat-inline-property.scss",
    templateUrl: "./sat-inline-property.html"
})
export class SatInlineProperty {
    /**
     * SERVICES
     */
    private readonly tooltipManager = inject(TooltipManager);

    /**
     * INPUTS
     */
    public readonly property = input.required<MenuItem>();

    /**
     * Handles mouse enter events.
     */
    protected onMouseEnter(event: MouseEvent): void {
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.tooltipManager.show(this.property().description, rect, TooltipAlignment.LEFT);
    }

    /**
     * Handles mouse leave events.
     */
    protected onMouseLeave(): void {
        this.tooltipManager.hide();
    }
}
