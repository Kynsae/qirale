import { Service, signal } from "@angular/core";

/**
 * Lists the available tooltip alignment values.
 */
export enum TooltipAlignment {
    LEFT = "left",
    TOP = "top",
    RIGHT = "right",
    BOTTOM = "bottom"
}

/**
 * Describes the tooltip config contract.
 */
interface TooltipConfig {
    text: string;
    x: number;
    y: number;
    anchorWidth: number;
    anchorHeight: number;
    align: TooltipAlignment;
    padding?: number;
}

const TOOLTIP_SHOW_TIMEOUT_MS = 800;

/**
 * Manages tooltip operations.
 */
@Service()
export class TooltipManager {
    public readonly config = signal<TooltipConfig | null>(null);
    public readonly isOpen = signal<boolean>(false);
    private showTimeout: ReturnType<typeof setTimeout> | null = null;

    /**
     * Shows the tooltip after a short delay.
     * @param text - The message that will be displayed.
     * @param rect - The element the tooltip is anchored to.
     * @param align - Alignment relative to the anchor position.
     * @param padding - Gap between the anchor and tooltip, in pixels. Defaults to the spacing token.
     */
    public show(text: string, rect: DOMRect, align: TooltipAlignment, padding?: number): void {
        this.clearShowTimeout();

        this.showTimeout = setTimeout(() => {
            this.config.set({
                text,
                x: rect.left,
                y: rect.top,
                anchorWidth: rect.width,
                anchorHeight: rect.height,
                align,
                ...(padding === undefined ? {} : { padding })
            });

            this.isOpen.set(true);
            this.showTimeout = null;
        }, TOOLTIP_SHOW_TIMEOUT_MS);
    }

    /**
     * Hides the active tooltip.
     */
    public hide(): void {
        this.clearShowTimeout();
        this.isOpen.set(false);
    }

    /**
     * Clears show timeout.
     */
    private clearShowTimeout(): void {
        if (this.showTimeout !== null) {
            clearTimeout(this.showTimeout);
            this.showTimeout = null;
        }
    }
}
