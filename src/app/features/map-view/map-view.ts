import {
    AfterViewInit,
    Component,
    ElementRef,
    OnDestroy,
    effect,
    inject,
    signal,
    viewChild
} from "@angular/core";
import { MapAssetsData } from "./data-access/map-assets.data";
import { MapRenderer } from "./engine/webgl/map-renderer";
import type { MapViewMode } from "./models/map-view-mode";
import { SatelliteCatalogStore } from "../satellite-catalog/state/satellite-catalog.store";
import { SatellitePositionStore } from "./state/satellite-position.store";
import { UserLocationService } from "../../shared/services/user-location.service";
import { MapViewCommandStore } from "./state/map-view-command.store";

@Component({
    selector: "app-map-view",
    styleUrl: "./map-view.scss",
    templateUrl: "./map-view.html"
})
export class MapView implements AfterViewInit, OnDestroy {
    /** SERVICES */
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly mapAssets = inject(MapAssetsData);
    private readonly satelliteCatalog = inject(SatelliteCatalogStore);
    private readonly satellitePositions = inject(SatellitePositionStore);
    private readonly userLocation = inject(UserLocationService);
    private readonly mapViewCommands = inject(MapViewCommandStore);

    /** SIGNALS */
    protected readonly mode = this.mapViewCommands.mode;
    protected readonly dayNightEnabled = this.mapViewCommands.dayNightEnabled;
    protected readonly status = signal("Loading map data…");
    private readonly rendererReady = signal(false);
    protected readonly selectedSatellite = this.satellitePositions.selectedSatellite;

    /** VIEW QUERIES */
    private readonly mapCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>("mapCanvas");
    private readonly mapLabelsCanvas =
        viewChild.required<ElementRef<HTMLCanvasElement>>("mapLabelsCanvas");

    /** RENDERER STATE */
    private renderer?: MapRenderer;

    constructor() {
        effect(() => this.satellitePositions.setCatalog(this.satelliteCatalog.satellites()));
        effect(() => this.satellitePositions.setSelection(this.satelliteCatalog.searchResults()));
        effect(() => {
            const positions = this.satellitePositions.positions();
            this.renderer?.setSatellitePositions(positions);
        });
        effect(() => {
            const selectedOrbit = this.satellitePositions.selectedOrbit();
            this.renderer?.setSelectedOrbit(selectedOrbit);
        });
        effect(() => {
            const activeCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
            this.renderer?.setActiveSatelliteCatalogIndex(activeCatalogIndex);
        });
        effect(() => {
            const label = this.selectedSatellite()?.name ?? "";
            if (!this.rendererReady()) return;
            this.renderer?.setActiveSatelliteLabel(label);
        });
        effect(() => {
            const followedCatalogIndex = this.satellitePositions.followedSatelliteCatalogIndex();
            this.renderer?.setFollowedSatellite(followedCatalogIndex);
        });
        effect(() => {
            const location = this.userLocation.location();
            this.renderer?.setUserLocation(location);
        });
        effect(() => {
            const request = this.satellitePositions.centerRequest();
            const positions = this.satellitePositions.positions();
            if (!request || !positions || !this.rendererReady() || !this.renderer) return;

            if (this.renderer.centerOnSatellite(request.catalogIndex, positions)) {
                this.satellitePositions.completeCenterRequest(request.requestId);
            }
        });
        effect(() => {
            const request = this.mapViewCommands.centerRequest();
            if (!request || !this.rendererReady() || !this.renderer) return;

            this.satellitePositions.stopFollowingSatellite();
            this.renderer.centerOnLocation(request.coordinates);
            this.mapViewCommands.completeCenterRequest(request.requestId);
        });
        effect(() => {
            const requests = this.mapViewCommands.zoomRequests();
            if (requests.length === 0 || !this.rendererReady() || !this.renderer) return;

            for (const request of requests) {
                if (request.direction === "in") this.renderer.zoomIn();
                else this.renderer.zoomOut();
            }
            this.mapViewCommands.completeZoomRequests(requests[requests.length - 1]!.requestId);
        });
        effect(() => {
            const mode = this.mapViewCommands.mode();
            if (!this.rendererReady() || !this.renderer) return;

            this.renderer.setMode(mode);
        });
        effect(() => {
            const enabled = this.mapViewCommands.dayNightEnabled();
            if (!this.rendererReady() || !this.renderer) return;

            this.renderer.setDayNightEnabled(enabled);
        });
        effect(() => {
            const enabled = this.mapViewCommands.labelsEnabled();
            if (!this.rendererReady() || !this.renderer) return;

            this.renderer.setLabelsEnabled(enabled);
        });
        effect(() => {
            const enabled = this.mapViewCommands.gridEnabled();
            if (!this.rendererReady() || !this.renderer) return;

            this.renderer.setGridEnabled(enabled);
        });
        effect(() => {
            const enabled = this.mapViewCommands.coverageEnabled();
            if (!this.rendererReady() || !this.renderer) return;

            this.renderer.setCoverageEnabled(enabled);
        });
    }

    ngAfterViewInit(): void {
        try {
            this.renderer = new MapRenderer(
                this.mapCanvas().nativeElement,
                this.mapLabelsCanvas().nativeElement,
                this.host.nativeElement.parentElement,
                (message) => {
                    this.status.set(message);
                },
                (catalogIndex) => {
                    if (catalogIndex === null) {
                        this.satellitePositions.clearSelectedSatellite();
                        return;
                    }

                    const satellite = this.satelliteCatalog.satellites()[catalogIndex];
                    this.satellitePositions.selectSatellite(catalogIndex);
                    if (satellite) console.log("Satellite clicked:", satellite);
                },
                () => this.satellitePositions.stopFollowingSatellite()
            );
            this.renderer.setUserLocation(this.userLocation.location());
            this.renderer.setSatellitePositions(this.satellitePositions.positions());
            this.renderer.setSelectedOrbit(this.satellitePositions.selectedOrbit());
            this.renderer.setLabelsEnabled(this.mapViewCommands.labelsEnabled());
            this.renderer.setGridEnabled(this.mapViewCommands.gridEnabled());
            this.renderer.setCoverageEnabled(this.mapViewCommands.coverageEnabled());
            this.renderer.setActiveSatelliteCatalogIndex(
                this.satellitePositions.selectedSatelliteCatalogIndex()
            );
            this.renderer.setFollowedSatellite(
                this.satellitePositions.followedSatelliteCatalogIndex()
            );
            this.rendererReady.set(true);
            void this.mapAssets
                .load()
                .then((assets) => {
                    this.renderer?.loadAssets(assets);
                    this.status.set("");
                })
                .catch((error: unknown) => {
                    console.error("Could not load the local map assets.", error);
                    this.status.set("Map data or shaders could not be loaded.");
                });
        } catch (error) {
            console.error("Could not start the WebGL2 map viewer.", error);
            this.status.set("WebGL2 is unavailable.");
        }
    }

    ngOnDestroy(): void {
        this.renderer?.destroy();
    }

    protected toggleMode(): void {
        const nextMode = this.mode() === "globe" ? "mercator" : "globe";
        this.mapViewCommands.requestMode(nextMode);
    }

    protected toggleDayNight(): void {
        this.mapViewCommands.setDayNightEnabled(!this.dayNightEnabled());
    }

    protected zoomIn(): void {
        this.renderer?.zoomIn();
    }

    protected zoomOut(): void {
        this.renderer?.zoomOut();
    }
}
