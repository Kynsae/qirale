import { Component, input } from "@angular/core";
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
}
