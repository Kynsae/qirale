import { Component, input } from "@angular/core";

export interface GradientBarColors {
    readonly start: string;
    readonly end: string;
}

@Component({
    selector: "app-gradient-bar",
    styleUrl: "./gradient-bar.scss",
    templateUrl: "./gradient-bar.html"
})
export class GradientBar {
    public readonly colors = input.required<GradientBarColors>();
    public readonly minValue = input.required<string | number>();
    public readonly medianValue = input<string | number>("");
    public readonly maxValue = input.required<string | number>();
    /** Median position as a fraction from 0 to 1. */
    public readonly medianPosition = input(0.5);
    public readonly layout = input<"stacked" | "inline">("stacked");
}
