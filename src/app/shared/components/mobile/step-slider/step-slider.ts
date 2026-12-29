import { Component } from "@angular/core";

@Component({
    imports: [],
    selector: "app-step-slider",
    styleUrl: "./step-slider.scss",
    templateUrl: "./step-slider.html"
})
export class StepSlider {
    protected readonly VALUES = Array.from({ length: 60 }, (_, index) => index);
}
