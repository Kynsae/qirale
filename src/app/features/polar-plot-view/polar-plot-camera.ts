import { Service, signal } from "@angular/core";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const DEFAULT_ZOOM = 0.9;

/**
 * Controls the polar plot camera.
 */
@Service()
export class PolarPlotCamera {
    private readonly zoomState = signal(DEFAULT_ZOOM);
    readonly zoom = this.zoomState.asReadonly();

    /**
     * Changes the zoom for by.
     */
    public zoomBy(factor: number): void {
        if (!Number.isFinite(factor) || factor <= 0) return;
        this.zoomState.update((zoom) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * factor)));
    }

    /**
     * Resets the current state.
     */
    public reset(): void {
        this.zoomState.set(DEFAULT_ZOOM);
    }
}
