import { Service, signal } from "@angular/core";
import { clamp } from "../../core/utils/math";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const DEFAULT_ZOOM = 0.9;

/**
 * Describes the allowed polar plot pan range.
 */
export interface PolarPlotPanBounds {
    readonly maxDistance: number;
}

/**
 * Controls the polar plot camera.
 */
@Service()
export class PolarPlotCamera {
    private readonly zoomState = signal(DEFAULT_ZOOM);
    readonly zoom = this.zoomState.asReadonly();
    private readonly panState = signal({ x: 0, y: 0 });
    readonly pan = this.panState.asReadonly();

    /**
     * Changes the zoom for by.
     */
    public zoomBy(factor: number): void {
        if (!Number.isFinite(factor) || factor <= 0) return;
        this.zoomState.update((zoom) => clamp(zoom * factor, MIN_ZOOM, MAX_ZOOM));
    }

    /** Moves the plot while keeping it inside the supplied pan bounds. */
    public panBy(deltaX: number, deltaY: number, bounds: PolarPlotPanBounds): void {
        if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;

        this.panState.update((pan) => {
            const nextPan = constrainPan(
                { x: pan.x + deltaX, y: pan.y + deltaY },
                bounds.maxDistance
            );
            return nextPan.x === pan.x && nextPan.y === pan.y ? pan : nextPan;
        });
    }

    /** Keeps a saved pan position inside the current horizon radius. */
    public clampPan(bounds: PolarPlotPanBounds): void {
        this.panState.update((pan) => {
            const constrainedPan = constrainPan(pan, bounds.maxDistance);
            return constrainedPan.x === pan.x && constrainedPan.y === pan.y ? pan : constrainedPan;
        });
    }

    /**
     * Resets the current state.
     */
    public reset(): void {
        this.zoomState.set(DEFAULT_ZOOM);
        this.resetPan();
    }

    /** Recenters the plot without changing its zoom. */
    public resetPan(): void {
        this.panState.set({ x: 0, y: 0 });
    }
}

/** Keeps the plot's circular pan displacement within the horizon radius. */
function constrainPan(pan: { x: number; y: number }, maxDistance: number): typeof pan {
    const distance = Math.hypot(pan.x, pan.y);
    const constrainedDistance = clamp(distance, 0, maxDistance);
    if (constrainedDistance === distance || distance === 0) return pan;

    const scale = constrainedDistance / distance;
    return { x: pan.x * scale, y: pan.y * scale };
}
