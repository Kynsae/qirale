import { Component, input } from "@angular/core";
import { MenuItem } from "../../../features/sat-panel/sat-panel";

@Component({
    imports: [],
    selector: "app-sat-inline-property",
    styleUrl: "./sat-inline-property.scss",
    templateUrl: "./sat-inline-property.html"
})
export class SatInlineProperty {
    public readonly property = input.required<MenuItem>();
}
