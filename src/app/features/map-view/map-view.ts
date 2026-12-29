import {
    AfterViewInit,
    Component,
    ElementRef,
    OnDestroy,
    effect,
    inject,
    input,
    signal,
    viewChild
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { MapAssetsData } from "./data-access/map-assets.data";
import { MapRenderer } from "./engine/webgl/map-renderer";
import { SatellitePositionStore } from "./state/satellite-position.store";
import { UserLocationManager } from "../../core/services/user-location-manager";
import { MapApi } from "./state/map-api";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";
import { AppLoaderManager, APP_LOAD_TASK_IDS } from "../../core/services/app-loader-manager";
import { SatelliteDecayStore } from "../satellite-decay/satellite-decay.store";
import { ColorizeStore } from "./colorize/colorize.store";

/**
 * Provides the map view.
 */
@Component({
    selector: "app-map-view",
    host: {
        "[style.visibility]": "viewActive() ? 'visible' : 'hidden'"
    },
    styleUrl: "./map-view.scss",
    templateUrl: "./map-view.html"
})
export class MapView implements AfterViewInit, OnDestroy {
    public readonly viewActive = input(true);

    /**
     * SERVICES
     */
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly mapAssets = inject(MapAssetsData);
    private readonly satellitePositions = inject(SatellitePositionStore);
    private readonly userLocation = inject(UserLocationManager);
    private readonly mapApi = inject(MapApi);
    private readonly simulationClockManager = inject(SimulationClockManager);
    private readonly appLoaderManager = inject(AppLoaderManager);
    private readonly satelliteDecay = inject(SatelliteDecayStore);
    private readonly colorize = inject(ColorizeStore);

    /**
     * SIGNALS
     */
    protected readonly status = signal("Loading map data…");
    protected readonly selectedSatellite = this.satellitePositions.selectedSatellite;
    private readonly assetsReady = signal(false);

    /**
     * VIEW QUERIES
     */
    private readonly mapCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>("mapCanvas");
    private readonly mapLabelsCanvas =
        viewChild.required<ElementRef<HTMLCanvasElement>>("mapLabelsCanvas");

    /**
     * RENDERER STATE
     */
    private renderer?: MapRenderer;
    private lastDecayFocusKey: string | null = null;

    /**
     * Creates a new map view instance.
     */
    public constructor() {
        effect(() => {
            const colors = this.colorize.colorization().colors;
            const colorizeEnabled = this.colorize.selection() !== null;
            if (this.mapApi.ready()) this.renderer?.setSatelliteColors(colors, colorizeEnabled);
        });
        this.satellitePositions.positionStream
            .pipe(takeUntilDestroyed())
            .subscribe((event) => this.renderer?.setSatellitePositionStreamEvent(event));
        effect(() => {
            const positions = this.satellitePositions.positions();
            this.renderer?.setSatellitePositions(positions);
        });
        effect(() => {
            const revolutions = this.satellitePositions.orbitRevolutions();
            this.renderer?.setOrbitRevolutions(revolutions);
        });
        effect(() => {
            const selectedOrbit = this.satellitePositions.selectedOrbit();
            if (this.assetsReady()) this.renderer?.setSelectedOrbit(selectedOrbit);
        });
        effect(() => {
            const allOrbits = this.satellitePositions.allOrbits();
            if (this.assetsReady()) this.renderer?.setAllOrbits(allOrbits);
        });
        effect(() => {
            const activeCatalogIndices = this.satellitePositions.activeSatelliteCatalogIndices();
            this.renderer?.setActiveSatelliteCatalogIndices(activeCatalogIndices);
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
            const simulationTime = this.simulationClockManager.currentTime();
            this.renderer?.setSimulationTime(simulationTime);
        });
        effect(() => {
            const prediction = this.satelliteDecay.selectedPrediction();
            const decayedCatalogIndices = this.satelliteDecay.decayedCatalogIndices();
            this.renderer?.setDecayState(prediction, decayedCatalogIndices);

            if (!prediction) {
                this.lastDecayFocusKey = null;
                return;
            }

            if (!this.mapApi.ready()) return;
            const focusKey = [
                prediction.satelliteId,
                prediction.crossingTime,
                prediction.impactCenter[0],
                prediction.impactCenter[1]
            ].join(":");
            if (focusKey === this.lastDecayFocusKey) return;

            const followedCatalogIndex = this.satellitePositions.followedSatelliteCatalogIndex();
            if (followedCatalogIndex !== null) {
                this.lastDecayFocusKey = focusKey;
                return;
            }

            this.mapApi.camera.goTo({
                latitude: prediction.impactCenter[0],
                longitude: prediction.impactCenter[1]
            });
            this.lastDecayFocusKey = focusKey;
        });
        effect(() => {
            const location = this.userLocation.location();
            this.renderer?.setUserLocation(location);
        });
        effect(() => this.renderer?.setViewActive(this.viewActive()));
    }

    /**
     * Initializes behavior that depends on the component view.
     */
    public ngAfterViewInit(): void {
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

                    this.satellitePositions.selectSatellite(catalogIndex);
                },
                (catalogIndex) => {
                    const satellite = this.satellitePositions.selectSatellite(catalogIndex);
                    if (satellite) this.mapApi.followSatellite(satellite.id);
                },
                () => this.satellitePositions.stopFollowingSatellite(),
                () => this.simulationClockManager.getCurrentTime(),
                () => this.simulationClockManager.isPlaying()
            );
            this.renderer.setViewActive(this.viewActive());
            this.renderer.setUserLocation(this.userLocation.location());
            this.renderer.setSimulationTime(this.simulationClockManager.currentTime());
            this.renderer.setOrbitRevolutions(this.satellitePositions.orbitRevolutions());
            this.renderer.setSatellitePositions(this.satellitePositions.positions());
            this.renderer.setActiveSatelliteCatalogIndices(
                this.satellitePositions.activeSatelliteCatalogIndices()
            );
            this.renderer.setDecayState(
                this.satelliteDecay.selectedPrediction(),
                this.satelliteDecay.decayedCatalogIndices()
            );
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
                    this.assetsReady.set(true);
                    this.appLoaderManager.completeTask(APP_LOAD_TASK_IDS.mapAssets);
                    this.status.set("");
                })
                .catch((error: unknown) => {
                    if (this.renderer !== renderer || !this.mapApi.ready()) return;
                    console.error("Could not load the local map assets.", error);
                    this.appLoaderManager.failTask(APP_LOAD_TASK_IDS.mapAssets);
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
            this.appLoaderManager.failTask(APP_LOAD_TASK_IDS.mapAssets);
            this.mapApi.fail(error);
            this.status.set("WebGL2 is unavailable.");
        }
    }

    /**
     * Releases resources when the component is destroyed.
     */
    public ngOnDestroy(): void {
        const renderer = this.renderer;
        if (!renderer) return;
        this.mapApi.detachRenderer(renderer);
        renderer.destroy();
        this.renderer = undefined;
    }
}
