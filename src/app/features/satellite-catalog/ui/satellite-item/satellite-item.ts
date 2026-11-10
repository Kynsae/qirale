import { Component, input } from "@angular/core";
import {
    SATELLITE_NETWORK_LABELS,
    type SatelliteNetworkCode
} from "../../domain/satellite-networks.data";
import type { Satellite } from "../../domain/satellite.model";

@Component({
    imports: [],
    selector: "app-satellite-item",
    styleUrl: "./satellite-item.scss",
    templateUrl: "./satellite-item.html"
})
export class SatelliteItem {
    /** INPUTS */
    readonly satellite = input.required<Satellite>();

    protected networkLabel(network: SatelliteNetworkCode): string {
        return SATELLITE_NETWORK_LABELS[network];
    }

    /** Maps a catalog object type code to the label shown in the result row. */
    protected objectTypeLabel(objectType: number): string {
        switch (objectType) {
            case 0:
                return "PAYLOAD";
            case 1:
                return "ROCKET BODY";
            case 2:
                return "DEBRIS";
            case 3:
                return "UNKNOWN";
            case 4:
                return "OTHER";
            default:
                return "UNKNOWN";
        }
    }
}
