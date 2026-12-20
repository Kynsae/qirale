import { Component, computed, inject, input, signal } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { SimulationClockManager } from "../../../core/services/simulation-clock-manager";
import { NumericInput } from "../../components/numeric-input/numeric-input";

/**
 * Defines the time picker menu class.
 */
@Component({
    imports: [BaseContextMenu, NumericInput],
    selector: "app-time-picker-menu",
    styleUrl: "./time-picker-menu.scss",
    templateUrl: "./time-picker-menu.html"
})
export class TimePickerMenu {
    private readonly simulationClockManager = inject(SimulationClockManager);
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    private readonly currentDate = computed(
        () => new Date(this.simulationClockManager.currentTime())
    );
    protected readonly hour = computed(() => this.currentDate().getUTCHours());
    protected readonly minute = computed(() => this.currentDate().getUTCMinutes());
    protected readonly second = computed(() => this.currentDate().getUTCSeconds());
    protected readonly formattedTime = computed(
        () => `${this.pad(this.hour())}:${this.pad(this.minute())}:${this.pad(this.second())}`
    );

    private readonly focusedTimePart = signal<TimePart | null>(null);
    private readonly focusedValue = signal<number | null>(null);
    protected readonly hourInput = computed(() =>
        this.focusedTimePart() === "hours" ? (this.focusedValue() ?? this.hour()) : this.hour()
    );
    protected readonly minuteInput = computed(() =>
        this.focusedTimePart() === "minutes"
            ? (this.focusedValue() ?? this.minute())
            : this.minute()
    );
    protected readonly secondInput = computed(() =>
        this.focusedTimePart() === "seconds"
            ? (this.focusedValue() ?? this.second())
            : this.second()
    );

    /**
     * Focuses time part.
     */
    protected focusTimePart(part: TimePart): void {
        this.focusedTimePart.set(part);
        this.focusedValue.set(this.valueFor(part));
    }

    /**
     * Updates time part.
     */
    protected updateTimePart(part: TimePart, value: number): void {
        const maximum = part === "hours" ? 23 : 59;
        if (!Number.isInteger(value) || value < 0 || value > maximum) return;

        const date = new Date(this.simulationClockManager.getCurrentTime());
        if (part === "hours") date.setUTCHours(value);
        if (part === "minutes") date.setUTCMinutes(value);
        if (part === "seconds") date.setUTCSeconds(value);
        this.simulationClockManager.setTime(
            date.getUTCHours(),
            date.getUTCMinutes(),
            date.getUTCSeconds()
        );
    }

    /**
     * Clears focused state after editing ends.
     */
    protected finishEditing(part: TimePart): void {
        if (this.focusedTimePart() === part) {
            this.focusedTimePart.set(null);
            this.focusedValue.set(null);
        }
    }

    /**
     * Returns the value associated with the requested key.
     */
    private valueFor(part: TimePart): number {
        if (part === "hours") return this.hour();
        if (part === "minutes") return this.minute();
        return this.second();
    }

    /**
     * Pads a number to the requested width.
     */
    private pad(value: number): string {
        return String(value).padStart(2, "0");
    }
}

/**
 * Defines the time part type.
 */
type TimePart = "hours" | "minutes" | "seconds";
