import { Component, computed, input, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { interval, map, startWith } from "rxjs";

@Component({
    imports: [],
    selector: "app-time-slider",
    styleUrl: "./time-slider.scss",
    templateUrl: "./time-slider.html"
})
export class TimeSlider {
    // Time of acquisition of signal as a Unix timestamp in milliseconds.
    public readonly aos = input<number>();

    // Time of loss of signal as a Unix timestamp in milliseconds.
    public readonly los = input<number>();

    private readonly currentTime = toSignal(
        interval(1_000).pipe(
            startWith(0),
            map(() => Date.now())
        ),
        { initialValue: Date.now() }
    );

    // Position between AOS (0%) and LOS (100%) for the current time.
    public readonly cursorPercentage = computed(() => {
        const aos = this.aos();
        const los = this.los();

        if (aos === undefined || los === undefined || los <= aos) return 0;

        const percentage = ((this.currentTime() - aos) / (los - aos)) * 100;
        return Math.min(100, Math.max(0, percentage));
    });

    protected formatTime(timestamp: number | undefined): string {
        if (timestamp === undefined || !Number.isFinite(timestamp)) return "--:--";

        const date = new Date(timestamp);
        return Number.isFinite(date.getTime()) ? date.toISOString().slice(11, 16) : "--:--";
    }
}
