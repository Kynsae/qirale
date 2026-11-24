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
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { MapAssetsData } from "./data-access/map-assets.data";
import { MapRenderer } from "./engine/webgl/map-renderer";
import { SatelliteCatalogStore } from "../satellite-catalog/state/satellite-catalog.store";
import { SatellitePositionStore } from "./state/satellite-position.store";
import { UserLocationService } from "../../shared/services/user-location.service";
import { MapApi } from "./state/map-api";
import { SimulationClockService } from "../../shared/services/simulation-clock.service";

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
    private readonly mapApi = inject(MapApi);
    private readonly simulationClock = inject(SimulationClockService);

    /** SIGNALS */
    protected readonly status = signal("Loading map data…");
    protected readonly selectedSatellite = this.satellitePositions.selectedSatellite;

    /** VIEW QUERIES */
    private readonly mapCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>("mapCanvas");
    private readonly mapLabelsCanvas =
        viewChild.required<ElementRef<HTMLCanvasElement>>("mapLabelsCanvas");

    /** RENDERER STATE */
    private renderer?: MapRenderer;

    constructor() {
        this.satellitePositions.positionStream
            .pipe(takeUntilDestroyed())
            .subscribe((event) => this.renderer?.setSatellitePositionStreamEvent(event));
        effect(() => this.satellitePositions.setCatalog(this.satelliteCatalog.satellites()));
        effect(() =>
            this.satellitePositions.setActiveSatellites(this.satelliteCatalog.activeSatellites())
        );
        effect(() => {
            const positions = this.satellitePositions.positions();
            this.renderer?.setSatellitePositions(positions);
        });
        effect(() => {
            const selectedOrbit = this.satellitePositions.selectedOrbit();
            this.renderer?.setSelectedOrbit(selectedOrbit);
        });
        effect(() => {
            const selectedCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
            this.renderer?.setSelectedSatelliteCatalogIndex(selectedCatalogIndex);
        });
        effect(() => {
            const label = this.selectedSatellite()?.name ?? "";
            if (!this.mapApi.ready()) return;
            this.renderer?.setSelectedSatelliteLabel(label);
        });
        effect(() => {
            const followedCatalogIndex = this.satellitePositions.followedSatelliteCatalogIndex();
            this.renderer?.setFollowedSatellite(followedCatalogIndex);
        });
        effect(() => {
            const simulationTime = this.simulationClock.currentTime();
            const playing = this.simulationClock.isPlaying();
            const rate = this.simulationClock.rate();
            this.satellitePositions.setSimulationClock(
                this.simulationClock.getCurrentTime(),
                playing,
                rate
            );
            this.renderer?.setSimulationTime(simulationTime);
        });
        effect(() => {
            const location = this.userLocation.location();
            this.renderer?.setUserLocation(location);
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
                    this.mapApi.fail(new Error(message));
                },
                (catalogIndex) => {
                    if (catalogIndex === null) {
                        this.satellitePositions.clearSelectedSatellite();
                        return;
                    }

                    const satellite = this.satelliteCatalog.satellites()[catalogIndex];
                    this.satellitePositions.selectSatellite(catalogIndex);
                    if (satellite) console.log("Selected satellite:", satellite);
                },
                () => this.satellitePositions.stopFollowingSatellite(),
                () => this.simulationClock.getCurrentTime(),
                () => this.simulationClock.isPlaying()
            );
            this.renderer.setUserLocation(this.userLocation.location());
            this.renderer.setSimulationTime(this.simulationClock.currentTime());
            this.satellitePositions.setSimulationClock(
                this.simulationClock.getCurrentTime(),
                this.simulationClock.isPlaying(),
                this.simulationClock.rate()
            );
            this.renderer.setSatellitePositions(this.satellitePositions.positions());
            this.renderer.setSelectedOrbit(this.satellitePositions.selectedOrbit());
            this.renderer.setSelectedSatelliteCatalogIndex(
                this.satellitePositions.selectedSatelliteCatalogIndex()
            );
            this.renderer.setFollowedSatellite(
                this.satellitePositions.followedSatelliteCatalogIndex()
            );
            this.mapApi.attachRenderer(this.renderer);
            const renderer = this.renderer;
            void this.mapAssets
                .load()
                .then((assets) => {
                    if (this.renderer !== renderer || !this.mapApi.ready()) return;
                    renderer.loadAssets(assets);
                    this.status.set("");
                })
                .catch((error: unknown) => {
                    if (this.renderer !== renderer || !this.mapApi.ready()) return;
                    console.error("Could not load the local map assets.", error);
                    renderer.fail(error);
                    this.mapApi.fail(error);
                    this.status.set("Map data or shaders could not be loaded.");
                });
        } catch (error) {
            const renderer = this.renderer;
            if (renderer) {
                renderer.fail(error);
                this.mapApi.detachRenderer(renderer);
                renderer.destroy();
                this.renderer = undefined;
            }
            console.error("Could not start the WebGL2 map viewer.", error);
            this.mapApi.fail(error);
            this.status.set("WebGL2 is unavailable.");
        }
    }

    ngOnDestroy(): void {
        const renderer = this.renderer;
        if (!renderer) return;
        this.mapApi.detachRenderer(renderer);
        renderer.destroy();
        this.renderer = undefined;
    }
}
