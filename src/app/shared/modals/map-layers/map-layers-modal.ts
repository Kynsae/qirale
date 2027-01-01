import { Component, inject, input, signal, type Signal } from "@angular/core";
import { BaseModal } from "../base-modal/base-modal";
import {
    ContextMenuHorizontalAlignment,
    ContextMenuManager,
    ContextMenuVerticalAlignment
} from "../../../core/services/context-menu-manager";
import { SVGViewer } from "../../components/icon/svg-viewer";
import { AppIconName } from "../../../core/constants/app-icons.data";
import { SwitchButton } from "../../components/switch-button/switch-button";
import { MapApi, type DashboardView, type MapLayer } from "../../../features/map-view/state/map-api";
import { SatellitePositionStore } from "../../../features/map-view/state/satellite-position.store";
import {
    DropdownMenu,
    type DropdownMenuOption,
    type DropdownMenuResult
} from "../../context-menu/dropdown-menu/dropdown-menu";

const ORBIT_SCOPE_OPTIONS: readonly DropdownMenuOption[] = [
    { key: "selected", label: "SELECTED" },
    { key: "all", label: "ALL" }
];

interface LayerElement {
    icon: AppIconName;
    name: string;
    layer: MapLayer;
    active: Signal<boolean>;
}

@Component({
    imports: [BaseModal, SVGViewer, SwitchButton],
    selector: "app-map-layers-modal",
    styleUrl: "./map-layers-modal.scss",
    templateUrl: "./map-layers-modal.html"
})
export class MapLayersModal {
    protected readonly mapApi = inject(MapApi);
    private readonly contextMenuManager = inject(ContextMenuManager);
    private readonly satellitePositions = inject(SatellitePositionStore);
    protected readonly orbitScope = this.satellitePositions.orbitDisplayMode;
    public readonly isOpen = input.required<boolean>();
    protected readonly orbitDropdownOpen = signal(false);

    protected readonly MAP_MODES: readonly {
        name: string;
        view: DashboardView;
        preview: string;
    }[] = [
        {
            name: "3D GLOBE",
            view: "globe",
            preview: "images/globe.webp"
        },
        {
            name: "2D MAP",
            view: "map",
            preview: "images/map.webp"
        },
        {
            name: "SKY VIEW",
            view: "polar",
            preview: "images/polar.webp"
        }
    ];

    protected readonly LAYERS_SATELLITE: readonly LayerElement[] = [
        {
            icon: "cone",
            name: "COVERAGE",
            layer: "coverage",
            active: this.mapApi.coverageEnabled
        }
    ];

    protected readonly LAYERS_MAP: readonly LayerElement[] = [
        {
            icon: "grid",
            name: "GRID",
            layer: "grid",
            active: this.mapApi.gridEnabled
        },
        {
            icon: "sun",
            name: "SUNLIGHT",
            layer: "dayNight",
            active: this.mapApi.dayNightEnabled
        },
        {
            icon: "text",
            name: "LABELS",
            layer: "labels",
            active: this.mapApi.labelsEnabled
        }
    ];

    protected setMapView(view: DashboardView): void {
        this.mapApi.setActiveView(view);
    }

    protected setLayerEnabled(layer: MapLayer, enabled: boolean): void {
        this.mapApi.setLayerEnabled(layer, enabled);
    }

    /**
     * Opens the orbit display scope menu.
     */
    protected async openOrbitScopeMenu(event: MouseEvent): Promise<void> {
        if (this.orbitDropdownOpen()) return;

        const trigger = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.orbitDropdownOpen.set(true);

        try {
            const result = await this.contextMenuManager.show<DropdownMenuResult, DropdownMenu>(
                DropdownMenu,
                trigger.right,
                trigger.bottom,
                {
                    vertical: ContextMenuVerticalAlignment.BOTTOM,
                    horizontal: ContextMenuHorizontalAlignment.RIGHT
                },
                {
                    inputs: {
                        options: ORBIT_SCOPE_OPTIONS,
                        selectedKey: this.orbitScope(),
                        showNoneOption: false
                    },
                    verticalGapPx: 0
                }
            );

            if (result?.selectedKey === "selected" || result?.selectedKey === "all") {
                this.satellitePositions.setOrbitDisplayMode(result.selectedKey);
            }
        } finally {
            this.orbitDropdownOpen.set(false);
        }
    }
}
