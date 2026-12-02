import { Component, computed, inject, input } from "@angular/core";
import { SimulationClockManager } from "../../../core/services/simulation-clock-manager";

/**
 * Defines the time slider class.
 */
@Component({
    imports: [],
    selector: "app-time-slider",
    styleUrl: "./time-slider.scss",
    templateUrl: "./time-slider.html"
})
export class TimeSlider {
    private readonly simulationClockManager = inject(SimulationClockManager);

    /**
     * INPUTS
     */
    public readonly aos = input<number>();
    public readonly peak = input<number>();
    public readonly los = input<number>();

    // Position between AOS (0%) and LOS (100%) for the current time.
    protected readonly cursorPercentage = computed(() => {
        const aos = this.aos();
        const los = this.los();

        if (aos === undefined || los === undefined || los <= aos) return 0;

        const percentage = ((this.simulationClockManager.currentTime() - aos) / (los - aos)) * 100;
        return Math.min(100, Math.max(0, percentage));
    });

    /**
     * Formats time.
     */
    protected formatTime(timestamp: number | undefined): string {
        if (timestamp === undefined || !Number.isFinite(timestamp)) return "--:--";

        const date = new Date(timestamp);
        return Number.isFinite(date.getTime()) ? date.toISOString().slice(11, 16) : "--:--";
    }
}
