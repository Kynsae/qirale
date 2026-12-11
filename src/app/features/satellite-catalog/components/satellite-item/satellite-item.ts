import { Component, input, output } from "@angular/core";
import type { Satellite } from "../../../../core/models/satellite/satellite.model";

/**
 * Defines the satellite item class.
 */
@Component({
    imports: [],
    selector: "app-satellite-item",
    styleUrl: "./satellite-item.scss",
    templateUrl: "./satellite-item.html"
})
export class SatelliteItem {
    /**
     * INPUTS
     */
    public readonly satellite = input.required<Satellite>();
    public readonly isSelected = input(false);

    /**
     * OUTPUTS
     */
    public readonly selected = output<Satellite>();
}
