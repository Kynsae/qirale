import { Component, effect, inject, signal } from "@angular/core";
import { MapView } from "../map-view/map-view";
import { SearchPanel } from "../satellite-catalog/components/search-panel/search-panel";
import { SatPanel } from "../sat-panel/sat-panel";
import { SatellitePositionStore } from "../map-view/state/satellite-position.store";
import { MapControls } from "../map-controls/map-controls";
import { MenuBar } from "../menu-bar/menu-bar";
import { PolarPlotView } from "../polar-plot-view/polar-plot-view";
import { MapApi } from "../map-view/state/map-api";
import { SatelliteCatalogStore } from "../satellite-catalog/state/satellite-catalog.store";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";

/**
 * Defines the dashboard class.
 */
@Component({
    imports: [MapView, PolarPlotView, SearchPanel, SatPanel, MapControls, MenuBar],
    selector: "app-dashboard",
    styleUrl: "./dashboard.scss",
    templateUrl: "./dashboard.html"
})
export class Dashboard {
    /**
     * SERVICES
     */
    private readonly satPositionStore = inject(SatellitePositionStore);
    private readonly satelliteCatalog = inject(SatelliteCatalogStore);
    private readonly simulationClockManager = inject(SimulationClockManager);
    protected readonly mapApi = inject(MapApi);

    /**
     * SIGNALS
     */
    protected readonly selectedSatellite = this.satPositionStore.selectedSatellite;
    protected readonly searchPanelOpen = signal(false);

    /**
     * Creates a new dashboard instance.
     */
    constructor() {
        effect(() => this.satPositionStore.setCatalog(this.satelliteCatalog.satellites()));
        effect(() =>
            this.satPositionStore.setActiveSatellites(this.satelliteCatalog.activeSatellites())
        );
        effect(() => {
            this.simulationClockManager.currentTime();
            this.satPositionStore.setSimulationClock(
                this.simulationClockManager.getCurrentTime(),
                this.simulationClockManager.isPlaying(),
                this.simulationClockManager.rate()
            );
        });
    }
}
