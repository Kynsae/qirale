import { Component, computed, inject, signal } from "@angular/core";
import { SVGViewer } from "../../icon/svg-viewer";
import { ModalManager } from "../../../../core/services/modal-manager";
import { MapLayersModal } from "../../../modals/map-layers/map-layers-modal";

@Component({
    imports: [SVGViewer],
    selector: "app-tools-menu",
    styleUrl: "./tools-menu.scss",
    templateUrl: "./tools-menu.html"
})
export class ToolsMenu {
    private readonly modalManager = inject(ModalManager);
    public readonly hide = computed<boolean>(() => {
        return this.modalManager.modals().length > 0;
    });

    protected openMapLayer(): void {
        this.modalManager.open(MapLayersModal);
    }

    public tempTest(): void {

    }
}
