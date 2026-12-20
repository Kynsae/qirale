import {
    afterRenderEffect,
    Component,
    computed,
    DestroyRef,
    DOCUMENT,
    ElementRef,
    inject,
    input,
    output,
    signal,
    viewChild
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { fromEvent } from "rxjs";
import { SVGViewer } from "../../shared/components/icon/svg-viewer";
import { UserLocationManager } from "../../core/services/user-location-manager";
import { gpsCoordinatesToMapCoordinate, MapApi, type MapLayer } from "../map-view/state/map-api";
import {
    ContextMenuHorizontalAlignment,
    ContextMenuManager,
    ContextMenuVerticalAlignment
} from "../../core/services/context-menu-manager";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";
import { ContextMenuAction } from "../../core/models/context-menu/context-menu-action.model";
import { ContextMenuSection } from "../../core/models/context-menu/context-menu-section.model";
import { TooltipAlignment, TooltipManager } from "../../core/services/tooltip-manager";
import { PolarPlotCamera } from "../polar-plot-view/polar-plot-camera";
import { DatePickerMenu } from "../../shared/context-menu/date-picker-menu/date-picker-menu";
import { MapLayersMenu } from "../../shared/context-menu/map-layers-menu/map-layers-menu";
import { TimePickerMenu } from "../../shared/context-menu/time-picker-menu/time-picker-menu";
import { SatellitePositionStore } from "../map-view/state/satellite-position.store";
import { SatelliteCatalogStore } from "../satellite-catalog/state/satellite-catalog.store";
import { OrbitPredictionMenu } from "../../shared/context-menu/orbit-prediction-menu/orbit-prediction-menu";
import { ORBIT_PREDICTION_DEFAULT_REVOLUTIONS } from "../map-view/engine/orbit/satellite-position.model";
import { ColorizeMenu } from "../../shared/context-menu/colorize-menu/colorize-menu";
import { ColorizeStore } from "../map-view/colorize/colorize.store";
import {
    GRADIENT_COLORS,
    formatColorizeValue,
    type CategoryLegend
} from "../map-view/colorize/colorize";
import { GradientBar } from "../../shared/components/gradient-bar/gradient-bar";

/**
 * Defines the map control view type.
 */
type MapControlView = "polar" | "globe" | "map";

const ZOOM_STEP = 1.25;
const USER_LOCATION_ZOOM = 5;
const REAL_TIME_TOLERANCE_MS = 100;

/**
 * Defines the map controls class.
 */
@Component({
    imports: [SVGViewer, GradientBar],
    selector: "app-map-controls",
    styleUrl: "./map-controls.scss",
    templateUrl: "./map-controls.html"
})
export class MapControls {
    /**
     * SERVICES
     */
    private readonly destroyRef = inject(DestroyRef);
    private readonly doc = inject(DOCUMENT);
    private readonly userLocationManager = inject(UserLocationManager);
    private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>("searchInput");
    private readonly swatchTrack = viewChild<ElementRef<HTMLElement>>("swatchTrack");
    protected readonly satellitePositions = inject(SatellitePositionStore);
    protected readonly satelliteCatalog = inject(SatelliteCatalogStore);
    protected readonly colorize = inject(ColorizeStore);
    protected readonly colorizeSelection = this.colorize.selection;
    protected readonly GRADIENT_COLORS = GRADIENT_COLORS;
    protected readonly formatColorizeValue = formatColorizeValue;
    private readonly formatCount = new Intl.NumberFormat("en").format;
    protected readonly mapApi = inject(MapApi);
    private readonly polarPlotCamera = inject(PolarPlotCamera);
    protected readonly simulationClockManager = inject(SimulationClockManager);
    private readonly contextMenuManager = inject(ContextMenuManager);
    private readonly tooltipManager = inject(TooltipManager);

    public readonly searchPanelOpen = input(false);
    public readonly searchFocused = output<void>();
    public readonly searchCloseRequested = output<void>();

    /**
     * SIGNALS
     */
    protected readonly currentView = computed<MapControlView>(() => this.mapApi.activeView());
    protected readonly swatchWidth = signal<number | null>(null);
    protected readonly hasUserLocation = computed(
        () => this.userLocationManager.location() !== null
    );
    protected readonly isSelectedSatelliteTracked = computed(() => {
        const selectedCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
        return (
            selectedCatalogIndex !== null &&
            this.satellitePositions.followedSatelliteCatalogIndex() === selectedCatalogIndex
        );
    });
    protected readonly isOrbitPredictionActive = computed(
        () => this.satellitePositions.orbitRevolutions() !== ORBIT_PREDICTION_DEFAULT_REVOLUTIONS
    );
    protected readonly resetTimeDisabled = computed(() => {
        if (!this.simulationClockManager.isPlaying() || this.simulationClockManager.rate() !== 1)
            return false;
        return (
            Math.abs(this.simulationClockManager.currentTime() - Date.now()) <=
            REAL_TIME_TOLERANCE_MS
        );
    });

    /**
     * Creates a new map controls instance.
     */
    constructor() {
        afterRenderEffect({
            read: (onCleanup) => {
                this.colorize.colorization().categories;
                const track = this.swatchTrack()?.nativeElement;
                if (!track) return;

                this.swatchWidth.set(track.getBoundingClientRect().width);
                if (typeof ResizeObserver === "undefined") return;

                const observer = new ResizeObserver(([entry]) => {
                    this.swatchWidth.set(entry.contentRect.width);
                });
                observer.observe(track);
                onCleanup(() => observer.disconnect());
            }
        });

        fromEvent<KeyboardEvent>(this.doc, "keydown", { capture: true })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((event) => this.onGlobalKeydown(event));

        fromEvent<MouseEvent>(this.doc, "click")
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((event) => {
                const searchInput = this.searchInput()?.nativeElement;
                if (
                    searchInput &&
                    this.doc.activeElement === searchInput &&
                    !event.composedPath().includes(searchInput)
                ) {
                    searchInput.blur();
                }
            });
    }

    protected openSearchPanel(): void {
        this.searchFocused.emit();
    }

    protected closeSearchPanel(): void {
        this.searchCloseRequested.emit();
    }

    protected onSearchInput(event: Event): void {
        this.satelliteCatalog.setSearchQuery((event.target as HTMLInputElement).value);
    }

    /**
     * Handles location click events.
     */
    protected async onLocationClick(): Promise<void> {
        const location = await this.userLocationManager.getPosition();
        if (location) {
            if (this.mapApi.activeView() === "polar") {
                this.polarPlotCamera.reset();
                return;
            }
            this.mapApi.camera.goTo(gpsCoordinatesToMapCoordinate(location), {
                zoom: USER_LOCATION_ZOOM
            });
        }
    }

    /**
     * Handles time control mouse enter events.
     */
    protected onTimeControlMouseEnter(event: MouseEvent, text: string): void {
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.tooltipManager.show(text, rect, TooltipAlignment.TOP);
    }

    /**
     * Handles map tool mouse enter events.
     */
    protected onMapToolMouseEnter(event: MouseEvent, text: string): void {
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.tooltipManager.show(text, rect, TooltipAlignment.BOTTOM);
    }

    protected onCategorySwatchEnter(event: MouseEvent, category: CategoryLegend): void {
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        const count = `${this.formatCount(category.count)} ${category.count === 1 ? "OBJECT" : "OBJECTS"}`;
        this.tooltipManager.show(`${category.label}\n${count}`, rect, TooltipAlignment.BOTTOM);
    }

    protected onCategorySwatchLeave(): void {
        this.tooltipManager.hide();
    }

    /**
     * Handles time control mouse leave events.
     */
    protected onTimeControlMouseLeave(): void {
        this.tooltipManager.hide();
    }

    /**
     * Toggles following the selected satellite.
     */
    protected toggleSelectedSatelliteTracking(): void {
        const selectedCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
        if (
            selectedCatalogIndex !== null &&
            this.satellitePositions.followedSatelliteCatalogIndex() === selectedCatalogIndex
        ) {
            this.mapApi.stopFollowingSatellite();
            return;
        }

        const satellite = this.satellitePositions.selectedSatellite();
        if (satellite) this.mapApi.followSatellite(satellite.id);
    }

    /**
     * Handles zoom in events.
     */
    protected onZoomIn(): void {
        if (this.mapApi.activeView() === "polar") {
            this.polarPlotCamera.zoomBy(ZOOM_STEP);
            return;
        }
        this.mapApi.camera.zoomBy(ZOOM_STEP);
    }

    /**
     * Handles zoom out events.
     */
    protected onZoomOut(): void {
        if (this.mapApi.activeView() === "polar") {
            this.polarPlotCamera.zoomBy(1 / ZOOM_STEP);
            return;
        }
        this.mapApi.camera.zoomBy(1 / ZOOM_STEP);
    }

    /**
     * Changes the active map view.
     */
    protected changeView(name: MapControlView): void {
        this.contextMenuManager.close();
        this.mapApi.setActiveView(name);
    }

    /**
     * Toggles visibility of the selected map layer.
     */
    protected toggleLayer(layer: MapLayer, enabled: boolean): void {
        this.mapApi.setLayerEnabled(layer, !enabled);
    }

    private readonly MAP_LAYERS_MENU: ContextMenuSection[] = [
        {
            id: "satellites",
            name: "SATELLITES",
            actions: [
                {
                    id: "coverage",
                    label: "COVERAGE",
                    icon: "cone",
                    type: "toggle",
                    shortcut: ["C"],
                    active: this.mapApi.coverageEnabled,
                    toggle: () => this.toggleLayer("coverage", this.mapApi.coverageEnabled())
                }
            ]
        },
        {
            id: "map",
            name: "MAP",
            actions: [
                {
                    id: "grid",
                    label: "GRID",
                    icon: "grid",
                    type: "toggle",
                    shortcut: ["G"],
                    active: this.mapApi.gridEnabled,
                    toggle: () => this.toggleLayer("grid", this.mapApi.gridEnabled())
                },
                {
                    id: "sunlight",
                    label: "SUNLIGHT",
                    icon: "sun",
                    type: "toggle",
                    shortcut: ["S"],
                    active: this.mapApi.dayNightEnabled,
                    toggle: () => this.toggleLayer("dayNight", this.mapApi.dayNightEnabled())
                },
                {
                    id: "labels",
                    label: "LABELS",
                    icon: "text",
                    type: "toggle",
                    shortcut: ["L"],
                    active: this.mapApi.labelsEnabled,
                    toggle: () => this.toggleLayer("labels", this.mapApi.labelsEnabled())
                }
            ]
        }
    ];

    /**
     * Handles global keydown events.
     */
    private onGlobalKeydown(event: KeyboardEvent): void {
        if (
            (this.mapApi.activeView() !== "polar" && !this.mapApi.ready()) ||
            event.repeat ||
            event.isComposing ||
            this.isEditingText(event.target)
        ) {
            return;
        }

        if (this.handleTimeControlShortcut(event)) return;

        if (this.mapApi.activeView() === "polar") return;

        for (const section of this.MAP_LAYERS_MENU) {
            for (const action of section.actions) {
                if (!action.shortcut || !this.matchesShortcut(event, action.shortcut)) continue;

                event.preventDefault();
                this.activateAction(action);
                return;
            }
        }
    }

    /**
     * Handles time control shortcut.
     */
    private handleTimeControlShortcut(event: KeyboardEvent): boolean {
        if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;

        if (event.code === "Space" || event.key === " ") {
            event.preventDefault();
            this.simulationClockManager.togglePlayback();
            return true;
        }

        if (event.key === "ArrowLeft") {
            event.preventDefault();
            this.simulationClockManager.decreaseRate();
            return true;
        }

        if (event.key === "ArrowRight") {
            event.preventDefault();
            this.simulationClockManager.increaseRate();
            return true;
        }

        if (event.key.toLowerCase() === "r") {
            event.preventDefault();
            this.simulationClockManager.reset();
            return true;
        }

        return false;
    }

    /**
     * Runs the selected map control action.
     */
    private activateAction(action: ContextMenuAction): void {
        if (action.type === "toggle") {
            action.toggle();
            return;
        }

        action.action();
    }

    /**
     * Checks whether a keyboard event matches a configured shortcut.
     */
    private matchesShortcut(event: KeyboardEvent, shortcut: string[]): boolean {
        const keys = shortcut.map((key) => key.trim().toLowerCase()).filter(Boolean);
        const modifierKeys = new Set([
            "ctrl",
            "control",
            "shift",
            "alt",
            "option",
            "meta",
            "cmd",
            "command"
        ]);
        const mainKeys = keys.filter((key) => !modifierKeys.has(key));

        if (mainKeys.length !== 1) return false;

        /**
         * Checks whether the keyboard event has the requested modifier key.
         */
        const hasModifier = (...names: string[]): boolean =>
            names.some((name) => keys.includes(name));
        const hasCtrl = hasModifier("ctrl", "control");
        const hasAlt = hasModifier("alt", "option");
        const hasMeta = hasModifier("meta", "cmd", "command");
        const hasShift = hasModifier("shift");

        return (
            event.key.toLowerCase() === mainKeys[0] &&
            event.ctrlKey === hasCtrl &&
            event.altKey === hasAlt &&
            event.metaKey === hasMeta &&
            (!hasShift || event.shiftKey)
        );
    }

    /**
     * Checks whether focus is inside an editable text field.
     */
    private isEditingText(target: EventTarget | null): boolean {
        if (!(target instanceof Element)) return false;

        return Boolean(
            target.closest(
                "input, textarea, select, [contenteditable]:not([contenteditable='false'])"
            )
        );
    }

    protected readonly mapLayersMenuOpen = computed(() => {
        const state = this.contextMenuManager.state();
        return state?.component === MapLayersMenu && state.isOpen();
    });

    /**
     * Toggles the map layers menu.
     */
    protected toggleMapLayers(element: HTMLElement): void {
        const rect = element.getBoundingClientRect();
        void this.contextMenuManager.show(
            MapLayersMenu,
            rect.right,
            rect.bottom,
            {
                vertical: ContextMenuVerticalAlignment.BOTTOM,
                horizontal: ContextMenuHorizontalAlignment.RIGHT
            },
            {
                inputs: {
                    sections: this.MAP_LAYERS_MENU
                }
            }
        );
    }

    /**
     * Opens orbit prediction.
     */
    protected openOrbitPrediction(element: HTMLElement, event: MouseEvent): void {
        const parent = element.getBoundingClientRect();
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();

        void this.contextMenuManager.show(OrbitPredictionMenu, rect.left, parent.bottom, {
            vertical: ContextMenuVerticalAlignment.BOTTOM,
            horizontal: ContextMenuHorizontalAlignment.LEFT
        });
    }

    protected openColorizeMenu(element: HTMLElement, event: MouseEvent): void {
        const parent = element.getBoundingClientRect();
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();

        void this.contextMenuManager.show(ColorizeMenu, rect.left, parent.bottom, {
            vertical: ContextMenuVerticalAlignment.BOTTOM,
            horizontal: ContextMenuHorizontalAlignment.LEFT
        });
    }

    /**
     * Opens date picker.
     */
    protected openDatePicker(element: HTMLElement, event: MouseEvent): void {
        const parent = element.getBoundingClientRect();
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        void this.contextMenuManager.show(DatePickerMenu, rect.left + rect.width / 2, parent.top, {
            vertical: ContextMenuVerticalAlignment.TOP,
            horizontal: ContextMenuHorizontalAlignment.CENTER
        });
    }

    /**
     * Opens time picker.
     */
    protected openTimePicker(element: HTMLElement, event: MouseEvent): void {
        const parent = element.getBoundingClientRect();
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();

        void this.contextMenuManager.show(TimePickerMenu, rect.left + rect.width / 2, parent.top, {
            vertical: ContextMenuVerticalAlignment.TOP,
            horizontal: ContextMenuHorizontalAlignment.CENTER
        });
    }

    /**
     * Formats clock date.
     */
    protected formatClockDate(timestamp: number): string {
        return new Date(timestamp).toISOString().slice(0, 10);
    }

    /**
     * Formats clock time.
     */
    protected formatClockTime(timestamp: number): string {
        return new Date(timestamp).toISOString().slice(11, 19);
    }
}
