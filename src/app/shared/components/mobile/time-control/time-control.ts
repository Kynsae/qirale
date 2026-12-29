import { Component, signal } from "@angular/core";
import { SVGViewer } from "../../icon/svg-viewer";
import { StepSlider } from "../step-slider/step-slider";

@Component({
    imports: [SVGViewer, StepSlider],
    selector: "app-time-control",
    styleUrl: "./time-control.scss",
    templateUrl: "./time-control.html"
})
export class TimeControl {
    protected readonly isOpen = signal<boolean>(false);
    protected readonly timeSelection = signal<string>("hours");
    protected readonly cursorAlignment = signal<string>("hours");
    protected readonly value = signal<number>(0);

    protected open(): void {
        if (!this.isOpen()) {
            this.isOpen.set(true);
        }
    }

    protected close(event: MouseEvent): void {
        event.stopPropagation();
        this.isOpen.set(false);
    }

    protected selectTime(time: string): void {
        if (this.isOpen()) {
            this.timeSelection.set(time);
        }
    }
}
