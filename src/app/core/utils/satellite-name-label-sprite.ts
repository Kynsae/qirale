/**
 * Provides the value value.
 */
export const SATELLITE_NAME_LABEL_FONT_SIZE_CSS_PIXELS = 11;
/**
 * Provides the value value.
 */
export const SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS = 4;
/**
 * Provides the value value.
 */
export const SATELLITE_NAME_LABEL_OFFSET_CSS_PIXELS = 12;
/**
 * Provides the value value.
 */
export const SATELLITE_NAME_LABEL_POSITION_OFFSET_CSS_PIXELS =
    SATELLITE_NAME_LABEL_OFFSET_CSS_PIXELS - SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS;

/**
 * Caches a rasterized satellite name so animated views only move the label image.
 */
export class SatelliteNameLabelSprite {
    readonly canvas: HTMLCanvasElement;
    private readonly context: CanvasRenderingContext2D;
    private readonly fontFamily: string;
    private readonly textColor: string;
    private readonly shadowColor: string;
    private label = "";
    private pixelRatio = 0;

    /**
     * Creates a new satellite name label sprite instance.
     */
    constructor(styleSource: HTMLElement) {
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not create a 2D context for the satellite label.");
        this.canvas = canvas;
        this.context = context;

        const style = window.getComputedStyle(styleSource);
        const rootStyle = window.getComputedStyle(document.documentElement);
        this.fontFamily = style.fontFamily || "sans-serif";
        this.textColor =
            rootStyle.getPropertyValue("--surface-800").trim() || "rgba(255, 255, 255, 0.94)";
        this.shadowColor = rootStyle.getPropertyValue("--surface-000").trim() || "#000000";
    }

    /**
     * Returns the width of the label sprite.
     */
    get width(): number {
        return this.canvas.width;
    }

    /**
     * Returns the height of the label sprite.
     */
    get height(): number {
        return this.canvas.height;
    }

    /**
     * Updates the current state.
     */
    update(label: string, pixelRatio: number): boolean {
        if (this.label === label && this.pixelRatio === pixelRatio) return false;

        const context = this.context;
        context.font = `${SATELLITE_NAME_LABEL_FONT_SIZE_CSS_PIXELS}px ${this.fontFamily}`;
        const textWidth = Math.ceil(context.measureText(label).width);
        const width = textWidth + SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS * 2;
        const height =
            SATELLITE_NAME_LABEL_FONT_SIZE_CSS_PIXELS + SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS * 2;

        this.canvas.width = Math.max(1, Math.ceil(width * pixelRatio));
        this.canvas.height = Math.max(1, Math.ceil(height * pixelRatio));
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.font = `${SATELLITE_NAME_LABEL_FONT_SIZE_CSS_PIXELS}px ${this.fontFamily}`;
        context.textBaseline = "top";
        context.fillStyle = this.textColor;
        context.shadowColor = this.shadowColor;
        context.shadowOffsetY = 1;
        context.shadowBlur = 3;
        context.fillText(
            label,
            SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS,
            SATELLITE_NAME_LABEL_PADDING_CSS_PIXELS
        );

        this.label = label;
        this.pixelRatio = pixelRatio;
        return true;
    }

    /**
     * Draws the current layer.
     */
    draw(context: CanvasRenderingContext2D, centerX: number, top: number): void {
        if (!this.label || this.pixelRatio <= 0) return;
        const cssWidth = this.canvas.width / this.pixelRatio;
        const cssHeight = this.canvas.height / this.pixelRatio;
        context.drawImage(this.canvas, centerX - cssWidth / 2, top, cssWidth, cssHeight);
    }
}
