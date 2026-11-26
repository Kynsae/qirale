import { Service, signal } from "@angular/core";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;

@Service()
export class PolarPlotCamera {
    private readonly zoomState = signal(1);
    readonly zoom = this.zoomState.asReadonly();

    zoomBy(factor: number): void {
        if (!Number.isFinite(factor) || factor <= 0) return;
        this.zoomState.update((zoom) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * factor)));
    }

    reset(): void {
        this.zoomState.set(1);
    }
}
