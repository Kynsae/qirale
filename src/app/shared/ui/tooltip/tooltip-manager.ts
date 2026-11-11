import { Service, signal } from "@angular/core";

export enum TooltipAlignment {
    LEFT = "left",
    TOP = "top",
    RIGHT = "right",
    BOTTOM = "bottom"
}

interface TooltipConfig {
    text: string;
    x: number;
    y: number;
    anchorWidth: number;
    anchorHeight: number;
    align: TooltipAlignment;
}

@Service()
export class TooltipManager {
    public readonly config = signal<TooltipConfig | null>(null);
    public readonly isOpen = signal<boolean>(false);

    /**
     * Opens the tooltip menu.
     * @param text - The message that will be displayed.
     * @param x - Horizontal position in pixels.
     * @param y - Top edge of the anchor in pixels.
     * @param align - Alignment relative to the anchor position.
     * @param anchorHeight - Height of the element the tooltip is anchored to.
     */
    public open(text: string, rect: DOMRect, align: TooltipAlignment): void {
        this.config.set({
            text,
            x: rect.left,
            y: rect.top,
            anchorWidth: rect.width,
            anchorHeight: rect.height,
            align
        });

        this.isOpen.set(true);
    }

    public close() {
        this.isOpen.set(false);
    }
}
