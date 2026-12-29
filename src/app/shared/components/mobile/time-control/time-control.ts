import { Component, computed, inject, signal } from "@angular/core";
import { SimulationClockManager } from "../../../../core/services/simulation-clock-manager";
import { SVGViewer } from "../../icon/svg-viewer";
import { StepSlider } from "../step-slider/step-slider";

type TimeUnit = "hours" | "minutes" | "seconds";
const REAL_TIME_TOLERANCE_MS = 100;

@Component({
    imports: [SVGViewer, StepSlider],
    selector: "app-time-control",
    styleUrl: "./time-control.scss",
    templateUrl: "./time-control.html"
})
export class TimeControl {
    private readonly simulationClockManager = inject(SimulationClockManager);

    protected readonly isOpen = signal<boolean>(false);
    protected readonly timeSelection = signal<TimeUnit>("hours");
    protected readonly isRealTime = computed(() => {
        const currentTime = this.simulationClockManager.currentTime();
        return (
            this.simulationClockManager.isPlaying() &&
            this.simulationClockManager.rate() === 1 &&
            Math.abs(currentTime - Date.now()) <= REAL_TIME_TOLERANCE_MS
        );
    });
    protected readonly currentTimeParts = computed(() => {
        const date = new Date(this.simulationClockManager.currentTime());
        return {
            hours: date.getUTCHours(),
            minutes: date.getUTCMinutes(),
            seconds: date.getUTCSeconds()
        };
    });
    protected readonly selectedTimeValue = computed(
        () => this.currentTimeParts()[this.timeSelection()]
    );
    protected readonly displayHours = computed(() =>
        this.formatTimePart(this.currentTimeParts().hours)
    );
    protected readonly displayMinutes = computed(() =>
        this.formatTimePart(this.currentTimeParts().minutes)
    );
    protected readonly displaySeconds = computed(() =>
        this.formatTimePart(this.currentTimeParts().seconds)
    );

    protected open(): void {
        if (!this.isOpen()) {
            this.isOpen.set(true);
        }
    }

    protected close(event: MouseEvent): void {
        event.stopPropagation();
        this.isOpen.set(false);
    }

    protected reset(event: MouseEvent): void {
        event.stopPropagation();
        this.simulationClockManager.reset();
    }

    protected selectTime(time: TimeUnit): void {
        if (this.isOpen()) {
            this.timeSelection.set(time);
        }
    }

    protected setSelectedTime(value: number): void {
        const current = this.currentTimeParts();
        const unit = this.timeSelection();
        let hours = current.hours;
        let minutes = current.minutes;
        let seconds = current.seconds;

        if (unit === "hours") {
            hours = value;
        } else if (unit === "minutes") {
            minutes = value;
        } else {
            seconds = value;
        }

        this.simulationClockManager.setTime(hours, minutes, seconds);
    }

    protected carryTime(wraps: number): void {
        const current = this.currentTimeParts();
        let hours = current.hours;
        let minutes = current.minutes;

        if (this.timeSelection() === "hours") {
            hours += wraps * 24;
        } else if (this.timeSelection() === "minutes") {
            hours += wraps;
        } else {
            minutes += wraps;
        }

        this.simulationClockManager.setTime(hours, minutes, current.seconds);
    }

    private formatTimePart(value: number): string {
        return value.toString().padStart(2, "0");
    }
}
