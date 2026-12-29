import { Component, effect, inject, signal, untracked } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router } from "@angular/router";
import { filter } from "rxjs";
import { MapView } from "../map-view/map-view";
import { SearchPanel } from "../satellite-catalog/components/search-panel/search-panel";
import { SatPanel } from "../sat-panel/sat-panel";
import { SatellitePositionStore } from "../map-view/state/satellite-position.store";
import { MapControls } from "../map-controls/map-controls";
import { PolarPlotView } from "../polar-plot-view/polar-plot-view";
import { MapApi } from "../map-view/state/map-api";
import { SatelliteCatalogStore } from "../satellite-catalog/state/satellite-catalog.store";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";
import type { Satellite } from "../../core/models/satellite/satellite.model";
import { ResponsiveManager } from "../../core/services/responsive-manager";
import { MobileMapControls } from "../mobile-map-controls/mobile-map-controls";

/**
 * Defines the dashboard class.
 */
@Component({
    imports: [MapView, PolarPlotView, SearchPanel, SatPanel, MapControls, MobileMapControls],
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
    private readonly router = inject(Router);
    protected readonly responsiveManager = inject(ResponsiveManager);

    private readonly pendingUrl = signal<string | null>(null);
    private applyingUrl = false;
    protected readonly mapApi = inject(MapApi);

    /**
     * SIGNALS
     */
    protected readonly selectedSatellite = this.satPositionStore.selectedSatellite;
    protected readonly searchPanelOpen = signal(false);

    /**
     * Creates a new dashboard instance.
     */
    public constructor() {
        this.router.events
            .pipe(
                filter((event): event is NavigationEnd => event instanceof NavigationEnd),
                takeUntilDestroyed()
            )
            .subscribe((event) => {
                const navigation = this.router.currentNavigation();
                if (
                    navigation?.trigger === "imperative" &&
                    navigation.extras.state?.["selectionUrl"]
                )
                    return;
                this.pendingUrl.set(event.urlAfterRedirects);
            });
        this.satPositionStore.selectionChanges.pipe(takeUntilDestroyed()).subscribe((satellite) => {
            if (this.applyingUrl || this.pendingUrl() !== null) return;
            const commands = satellite ? ["/sat", satellite.id] : ["/"];
            void this.router.navigate(commands, { state: { selectionUrl: true } });
        });
        effect(() => {
            const satellites = this.satelliteCatalog.satellites();
            const activeSatellites = this.satelliteCatalog.activeSatellites();
            const pendingUrl = this.pendingUrl();
            this.satPositionStore.setCatalog(satellites);
            this.satPositionStore.setActiveSatellites(activeSatellites);
            if (pendingUrl === null || this.satelliteCatalog.loadStatus() !== "resolved") return;

            untracked(() => this.applyUrl(pendingUrl, satellites));
        });
        effect(() => {
            this.simulationClockManager.currentTime();
            this.satPositionStore.setSimulationClock(
                this.simulationClockManager.getCurrentTime(),
                this.simulationClockManager.isPlaying(),
                this.simulationClockManager.rate()
            );
        });
    }

    private applyUrl(url: string, satellites: readonly Satellite[]): void {
        const segments = this.router.parseUrl(url).root.children["primary"]?.segments ?? [];
        const id = segments.length === 2 && segments[0].path === "sat" ? segments[1].path : null;
        const index = id === null ? -1 : satellites.findIndex((satellite) => satellite.id === id);

        this.applyingUrl = true;
        try {
            if (index < 0) {
                this.satPositionStore.clearSelectedSatellite();
                if (id !== null) {
                    void this.router.navigateByUrl("/", {
                        replaceUrl: true,
                        state: { selectionUrl: true }
                    });
                }
            } else {
                if (!this.satelliteCatalog.activeSatellites().includes(satellites[index])) {
                    this.satelliteCatalog.setSearchQuery("");
                    this.satelliteCatalog.setFilters({
                        networks: [],
                        objectTypes: [],
                        orbitalRegimes: []
                    });
                    this.satPositionStore.setActiveSatellites(
                        this.satelliteCatalog.activeSatellites()
                    );
                }
                this.satPositionStore.selectSatellite(index);
            }
        } finally {
            this.applyingUrl = false;
            this.pendingUrl.set(null);
        }
    }
}
