import { Component, input, output } from "@angular/core";
import type { Satellite } from "../../../../core/models/satellite/satellite.model";

@Component({
    imports: [],
    selector: "app-satellite-item",
    styleUrl: "./satellite-item.scss",
    templateUrl: "./satellite-item.html"
})
export class SatelliteItem {
    /** INPUTS */
    readonly satellite = input.required<Satellite>();

    /** OUTPUTS */
    readonly selected = output<Satellite>();
}
