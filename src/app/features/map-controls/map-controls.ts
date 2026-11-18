import { Component, inject, signal } from "@angular/core";
import { SVGViewer } from "../../shared/ui/icon/svg-viewer";
import { UserLocationService } from "../../shared/services/user-location.service";
import { MapViewCommandStore } from "../map-view/state/map-view-command.store";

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

    /** SIGNALS */
    protected readonly currentView = signal("globe");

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

    protected changeView(name: string): void {

    }
}
