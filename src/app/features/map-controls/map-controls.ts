import { Component, computed, inject, signal } from "@angular/core";
import { SVGViewer } from "../../shared/ui/icon/svg-viewer";
import { UserLocationService } from "../../shared/services/user-location.service";
import { MapViewCommandStore } from "../map-view/state/map-view-command.store";
import { ContextMenuManager } from "../../shared/services/context-menu-manager";
import { ContextMenuSection } from "../../shared/models/context-menu-section.model";

type MapControlView = "polar" | "globe" | "map";

@Component({
    imports: [SVGViewer],
    selector: "app-map-controls",
    styleUrl: "./map-controls.scss",
    templateUrl: "./map-controls.html"
})
export class MapControls {
    /** SERVICES */
    private readonly locationService = inject(UserLocationService);
    private readonly mapViewCommands = inject(MapViewCommandStore);
    private readonly contextMenuManager = inject(ContextMenuManager);

    /** SIGNALS */
    protected readonly currentView = computed<MapControlView>(() =>
        this.mapViewCommands.mode() === "globe" ? "globe" : "map"
    );
    private readonly testOrbitVisibility = signal(false);

    protected async onLocationClick(): Promise<void> {
        const location = await this.locationService.getPosition();
        if (location) this.mapViewCommands.requestCenterOnLocation(location);
    }

    protected onZoomIn(): void {
        this.mapViewCommands.requestZoomIn();
    }

    protected onZoomOut(): void {
        this.mapViewCommands.requestZoomOut();
    }

    protected changeView(name: MapControlView): void {
        if (name === "polar") return;

        this.mapViewCommands.requestMode(name === "map" ? "mercator" : "globe");
    }

    private readonly MAP_LAYERS_MENU: ContextMenuSection[] = [
        {
            id: "satellites",
            name: "SATELLITES",
            actions: [
                {
                    id: "orbits",
                    label: "ORBITS",
                    icon: "orbit",
                    type: "toggle",
                    active: this.testOrbitVisibility,
                    toggle: () => this.testOrbitVisibility.update((active) => !active)
                },
                {
                    id: "coverage",
                    label: "COVERAGE",
                    icon: "cone",
                    type: "toggle",
                    active: this.mapViewCommands.coverageEnabled,
                    toggle: () =>
                        this.mapViewCommands.setCoverageEnabled(
                            !this.mapViewCommands.coverageEnabled()
                        )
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
                    active: this.mapViewCommands.gridEnabled,
                    toggle: () =>
                        this.mapViewCommands.setGridEnabled(!this.mapViewCommands.gridEnabled())
                },
                {
                    id: "sunlight",
                    label: "SUNLIGHT",
                    icon: "sun",
                    type: "toggle",
                    active: this.mapViewCommands.dayNightEnabled,
                    toggle: () =>
                        this.mapViewCommands.setDayNightEnabled(
                            !this.mapViewCommands.dayNightEnabled()
                        )
                },
                {
                    id: "labels",
                    label: "LABELS",
                    icon: "text",
                    type: "toggle",
                    active: this.mapViewCommands.labelsEnabled,
                    toggle: () =>
                        this.mapViewCommands.setLabelsEnabled(!this.mapViewCommands.labelsEnabled())
                }
            ]
        }
    ];

    protected readonly mapLayersMenuOpen = computed(
        () => this.contextMenuManager.state()?.sections === this.MAP_LAYERS_MENU
    );

    protected toggleMapLayers(event: MouseEvent): void {
        event.preventDefault();

        if (this.mapLayersMenuOpen()) {
            this.contextMenuManager.close();
            return;
        }

        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.contextMenuManager.open({
            x: rect.right,
            y: rect.bottom + 20,
            align: "right",
            sections: this.MAP_LAYERS_MENU
        });
    }
}
