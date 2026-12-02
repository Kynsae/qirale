/**
 * Describes the viewport center offset contract.
 */
export interface ViewportCenterOffset {
    readonly x: number;
    readonly y: number;
}

/**
 * Returns rounded canvas-pixel offsets that align a full-screen canvas to its viewport center.
 */
export function getViewportCenterOffset(
    canvasBounds: DOMRect,
    viewportBounds: DOMRect | null | undefined,
    pixelWidth: number,
    pixelHeight: number
): ViewportCenterOffset {
    if (!viewportBounds) return { x: 0, y: 0 };

    const horizontalScale = pixelWidth / Math.max(canvasBounds.width, 1);
    const verticalScale = pixelHeight / Math.max(canvasBounds.height, 1);
    return {
        x: Math.round(
            (viewportBounds.left +
                viewportBounds.width / 2 -
                (canvasBounds.left + canvasBounds.width / 2)) *
                horizontalScale
        ),
        y: Math.round(
            (canvasBounds.top +
                canvasBounds.height / 2 -
                (viewportBounds.top + viewportBounds.height / 2)) *
                verticalScale
        )
    };
}
