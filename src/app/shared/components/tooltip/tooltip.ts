import { Component, computed, HostListener, inject } from "@angular/core";
import { TooltipAlignment, TooltipManager } from "../../../core/services/tooltip-manager";

/**
 * Defines the tooltip class.
 */
@Component({
    imports: [],
    selector: "app-tooltip",
    styleUrl: "./tooltip.scss",
    templateUrl: "./tooltip.html"
})
export class Tooltip {
    /**
     * SERVICES
     */
    private readonly tooltipManager = inject(TooltipManager);

    /**
     * Hides on click.
     */
    @HostListener("document:click")
    private hideOnClick(): void {
        this.tooltipManager.hide();
    }

    /**
     * Hides on keydown.
     */
    @HostListener("document:keydown")
    private hideOnKeydown(): void {
        this.tooltipManager.hide();
    }

    /**
     * SIGNALS
     */
    protected readonly config = this.tooltipManager.config.asReadonly();
    protected readonly isOpen = this.tooltipManager.isOpen.asReadonly();
    protected readonly TooltipAlignment = TooltipAlignment;
    protected readonly alignment = computed(() => this.config()?.align ?? TooltipAlignment.LEFT);
    protected readonly padding = computed(() => {
        const padding = this.config()?.padding;
        return padding === undefined ? null : `${padding}px`;
    });
    protected readonly layout = computed(() => {
        const config = this.config();

        if (!config) {
            return null;
        }

        const sidePlacement =
            config.align === TooltipAlignment.LEFT || config.align === TooltipAlignment.RIGHT;
        const centeredPlacement =
            config.align === TooltipAlignment.TOP || config.align === TooltipAlignment.BOTTOM;

        return {
            left:
                config.x +
                (config.align === TooltipAlignment.RIGHT
                    ? config.anchorWidth
                    : centeredPlacement
                      ? config.anchorWidth / 2
                      : 0),
            top: config.y + (config.align === TooltipAlignment.BOTTOM ? config.anchorHeight : 0),
            height: sidePlacement ? config.anchorHeight : null
        };
    });
}
