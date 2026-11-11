import { Component, inject, input } from "@angular/core";
import { MenuItem } from "../../../features/sat-panel/sat-panel";
import { TooltipAlignment, TooltipManager } from "../tooltip/tooltip-manager";

@Component({
    imports: [],
    selector: "app-sat-inline-property",
    styleUrl: "./sat-inline-property.scss",
    templateUrl: "./sat-inline-property.html"
})
export class SatInlineProperty {
    /** CONSTANTS */
    private readonly TOOLTIP_SHOW_TIMEOUT_MS: number = 800;

    /** SERVICES */
    private readonly tooltipManager = inject(TooltipManager);

    /** INPUTS */
    public readonly property = input.required<MenuItem>();

    /** VARIABLES */
    private timeout: any = null;

    protected onMouseEnter(event: MouseEvent): void {
        if (this.timeout) {
            clearTimeout(this.timeout);
        }

        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();

        this.timeout = setTimeout(() => {
            this.tooltipManager.open(
                this.property().description,
                rect,
                TooltipAlignment.LEFT
            );
        }, this.TOOLTIP_SHOW_TIMEOUT_MS);
    }

    protected onMouseLeave(): void {
        this.tooltipManager.close();
        clearTimeout(this.timeout);
    }
}
