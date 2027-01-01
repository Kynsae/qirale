import { Component, computed, inject, signal } from "@angular/core";
import { SVGViewer } from "../../icon/svg-viewer";
import { ModalManager } from "../../../../core/services/modal-manager";
import { MapLayersModal } from "../../../modals/map-layers/map-layers-modal";
import { UserLocationManager } from "../../../../core/services/user-location-manager";
import { PolarPlotCamera } from "../../../../features/polar-plot-view/polar-plot-camera";
import { gpsCoordinatesToMapCoordinate, MapApi } from "../../../../features/map-view/state/map-api";

const USER_LOCATION_ZOOM = 5;

@Component({
    imports: [SVGViewer],
    selector: "app-tools-menu",
    styleUrl: "./tools-menu.scss",
    templateUrl: "./tools-menu.html"
})
export class ToolsMenu {
    private readonly modalManager = inject(ModalManager);
    private readonly userLocationManager = inject(UserLocationManager);
    private readonly mapApi = inject(MapApi);
    private readonly polarPlotCamera = inject(PolarPlotCamera);
    protected readonly hasUserLocation = computed(
        () => this.userLocationManager.location() !== null
    );
    public readonly hide = computed<boolean>(() => {
        return this.modalManager.modals().length > 0;
    });

    protected openMapLayer(): void {
        this.modalManager.open(MapLayersModal);
    }

    protected async askLocation(): Promise<void> {
        const location = await this.userLocationManager.getPosition();
        if (!location) return;

        if (this.mapApi.activeView() === "polar") {
            this.polarPlotCamera.reset();
            return;
        }

        this.mapApi.camera.goTo(gpsCoordinatesToMapCoordinate(location), {
            zoom: USER_LOCATION_ZOOM
        });
    }

    public tempTest(): void {

    }
}
