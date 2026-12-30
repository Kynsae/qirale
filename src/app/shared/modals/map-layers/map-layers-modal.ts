import { Component, inject, input } from "@angular/core";
import { BaseModal } from "../base-modal/base-modal";
import { ModalRef } from "../../../core/services/modal-manager";
import { SVGViewer } from "../../components/icon/svg-viewer";
import { AppIconName } from "../../../core/constants/app-icons.data";

interface LayerElement {
    icon: AppIconName;
    name: string;
    active: boolean;
}

@Component({
    imports: [BaseModal, SVGViewer],
    selector: "app-map-layers-modal",
    styleUrl: "./map-layers-modal.scss",
    templateUrl: "./map-layers-modal.html"
})
export class MapLayersModal {
    private readonly modalRef = inject<ModalRef<any>>(ModalRef);
    public readonly isOpen = input.required<boolean>();

    protected readonly MAP_MODES = [
        {
            name: "3D GLOBE",
            preview: ""
        },
        {
            name: "3D GLOBE",
            preview: ""
        },
        {
            name: "3D GLOBE",
            preview: ""
        }
    ];

    protected readonly LAYERS: LayerElement[] = [
        {
            icon: "orbit",
            name: "ORBITS",
            active: false
        },
        {
            icon: "cone",
            name: "COVERAGE",
            active: false
        },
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
    ];
}
