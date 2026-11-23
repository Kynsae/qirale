import { Component, inject } from "@angular/core";
import { MapView } from "../map-view/map-view";
import { SearchPanel } from "../satellite-catalog/ui/search-panel/search-panel";
import { SatPanel } from "../sat-panel/sat-panel";
import { SatellitePositionStore } from "../map-view/state/satellite-position.store";
import { MapControls } from "../map-controls/map-controls";
import { MenuBar } from "../menu-bar/menu-bar";

@Component({
    imports: [MapView, SearchPanel, SatPanel, MapControls, MenuBar],
    selector: "app-dashboard",
    styleUrl: "./dashboard.scss",
    templateUrl: "./dashboard.html"
})
export class Dashboard {
    /** SERVICES */
    private readonly satPositionStore = inject(SatellitePositionStore);

    /** SIGNALS */
    protected readonly selectedSatellite = this.satPositionStore.selectedSatellite;
}
