import { Component, computed, inject } from "@angular/core";
import { GlbModelViewer } from "../../shared/components/glb-model-viewer/glb-model-viewer";
import { publicAssetUrl } from "../../core/utils/public-asset-url";
import { resolveSatelliteModelSource } from "./satellite-model/satellite-model.asset";
import { SatelliteModelViewManager } from "./satellite-model-view-manager";
import { SVGViewer } from "../../shared/components/icon/svg-viewer";
import { SatellitePassManager } from "../../core/services/satellite-pass-manager";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";

function formatMetric(value: number | null | undefined, fractionDigits: number, unit = ""): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return "—";
    return `${value.toFixed(fractionDigits)}${unit}`;
}

/**
 * Provides the sat model view.
 */
@Component({
    imports: [GlbModelViewer, SVGViewer],
    selector: "app-sat-model-view",
    styleUrl: "./sat-model-view.scss",
    templateUrl: "./sat-model-view.html"
})
export class SatModelView {
    /**
     * SERVICES
     */
    private readonly satelliteModelViewManager = inject(SatelliteModelViewManager);
    private readonly satellitePassManager = inject(SatellitePassManager);
    private readonly simulationClockManager = inject(SimulationClockManager);

    protected readonly isOpen = this.satelliteModelViewManager.isOpen;
    protected readonly selectedSatellite = this.satelliteModelViewManager.selectedSatellite;
    protected readonly modelSource = computed(() => {
        const source = resolveSatelliteModelSource(this.selectedSatellite());
        return source ? publicAssetUrl(source) : null;
    });
    protected readonly currentMetrics = computed(() =>
        this.satellitePassManager.calculateCurrentMetrics(
            this.selectedSatellite(),
            this.simulationClockManager.currentTime()
        )
    );
    protected readonly leftProperties = computed(() => {
        const metrics = this.currentMetrics();
        return [
            { name: "LATITUDE", value: formatMetric(metrics?.latitude, 5, "°") },
            { name: "LONGITUDE", value: formatMetric(metrics?.longitude, 5, "°") },
            { name: "AZIMUTH", value: formatMetric(metrics?.azimuthDegrees, 1, "°") },
            { name: "ELEVATION", value: formatMetric(metrics?.elevationDegrees, 1, "°") },
            { name: "BRIGHTNESS", value: formatMetric(metrics?.brightnessPercent, 0, "%") }
        ];
    });
    protected readonly rightProperties = computed(() => {
        const metrics = this.currentMetrics();
        const satellite = this.selectedSatellite();
        return [
            { name: "SPEED", value: formatMetric(metrics?.speedKmh, 0, " KM/H") },
            { name: "ALTITUDE", value: formatMetric(metrics?.altitudeKm, 1, " KM") },
            { name: "NETWORK", value: satellite?.network ?? "—" },
            { name: "TYPE", value: satellite?.type ?? "—" },
            { name: "ORBITAL REGIME", value: satellite?.orbitalRegime ?? "—" }
        ];
    });

    /**
     * Closes the active menu.
     */
    protected close(): void {
        this.satelliteModelViewManager.close();
    }
}
