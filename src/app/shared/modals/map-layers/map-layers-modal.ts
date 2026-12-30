import { Component, inject, input } from "@angular/core";
import { BaseModal } from "../base-modal/base-modal";
import { ModalRef } from "../../../core/services/modal-manager";
import { SVGViewer } from "../../components/icon/svg-viewer";
import { AppIconName } from "../../../core/constants/app-icons.data";
import { SwitchButton } from "../../components/switch-button/switch-button";
import { MapApi, type DashboardView } from "../../../features/map-view/state/map-api";

interface LayerElement {
    icon: AppIconName;
    name: string;
    active: boolean;
}

@Component({
    imports: [BaseModal, SVGViewer, SwitchButton],
    selector: "app-map-layers-modal",
    styleUrl: "./map-layers-modal.scss",
    templateUrl: "./map-layers-modal.html"
})
export class MapLayersModal {
    private readonly modalRef = inject<ModalRef<any>>(ModalRef);
    protected readonly mapApi = inject(MapApi);
    public readonly isOpen = input.required<boolean>();

    protected readonly MAP_MODES: readonly {
        name: string;
        view: DashboardView;
        preview: string;
    }[] = [
        {
            name: "3D GLOBE",
            view: "globe",
            preview: "images/map.webp"
        },
        {
            name: "2D MAP",
            view: "map",
            preview: "images/map.webp"
        },
        {
            name: "SKY VIEW",
            view: "polar",
            preview: "images/map.webp"
        }
    ];

    protected readonly LAYERS_SATELLITE: LayerElement[] = [
        {
            icon: "orbit",
            name: "ORBITS",
            active: false
        },
        {
            icon: "cone",
            name: "COVERAGE",
            active: false
        }
    ];

    protected readonly LAYERS_MAP: LayerElement[] = [
        {
            icon: "grid",
            name: "GRID",
            active: false
        },
        {
            icon: "sun",
            name: "SUNLIGHT",
            active: false
        },
        {
            icon: "text",
            name: "LABELS",
            active: false
        }
    ];

    protected setMapView(view: DashboardView): void {
        this.mapApi.setActiveView(view);
    }
}
