import { Component, inject } from "@angular/core";
import { TooltipAlignment, TooltipManager } from "./tooltip-manager";

@Component({
    imports: [],
    selector: "app-tooltip",
    styleUrl: "./tooltip.scss",
    templateUrl: "./tooltip.html"
})
export class Tooltip {
    /** SERVICES */
    private readonly tooltipManager = inject(TooltipManager);

    /** SIGNALS */
    protected readonly config = this.tooltipManager.config.asReadonly();
    protected readonly isOpen = this.tooltipManager.isOpen.asReadonly();
}
