import { Component } from "@angular/core";
import { TimeControl } from "../../shared/components/mobile/time-control/time-control";

@Component({
    imports: [
        TimeControl
    ],
    selector: "app-mobile-map-controls",
    styleUrl: "./mobile-map-controls.scss",
    templateUrl: "./mobile-map-controls.html"
})
export class MobileMapControls {}
