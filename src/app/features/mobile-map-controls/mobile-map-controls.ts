import { Component } from "@angular/core";
import { TimeControl } from "../../shared/components/mobile/time-control/time-control";
import { ToolsMenu } from "../../shared/components/mobile/tools-menu/tools-menu";

@Component({
    imports: [
        TimeControl,
        ToolsMenu
    ],
    selector: "app-mobile-map-controls",
    styleUrl: "./mobile-map-controls.scss",
    templateUrl: "./mobile-map-controls.html"
})
export class MobileMapControls {}
