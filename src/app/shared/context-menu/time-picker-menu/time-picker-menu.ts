import { Component, computed, inject, input, signal } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { SimulationClockManager } from "../../../core/services/simulation-clock-manager";

@Component({
    imports: [BaseContextMenu],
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
    protected readonly hour = computed(() => this.pad(this.currentDate().getUTCHours()));
    protected readonly minute = computed(() => this.pad(this.currentDate().getUTCMinutes()));
    protected readonly second = computed(() => this.pad(this.currentDate().getUTCSeconds()));
    protected readonly formattedTime = computed(
        () => `${this.hour()}:${this.minute()}:${this.second()}`
    );

    private readonly focusedTimePart = signal<TimePart | null>(null);
    private readonly focusedValue = signal<string | null>(null);
    private mouseIsDown = false;
    private selectAfterMouseUp = false;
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

    protected focusTimePart(part: TimePart, event: FocusEvent): void {
        this.focusedTimePart.set(part);
        this.focusedValue.set(this.valueFor(part));

        const input = event.target;
        if (input instanceof HTMLInputElement) {
            if (this.mouseIsDown) {
                this.selectAfterMouseUp = true;
            } else {
                window.setTimeout(() => input.select());
            }
        }
    }

    protected beginMouseFocus(): void {
        this.mouseIsDown = true;
        this.selectAfterMouseUp = false;
    }

    protected finishMouseFocus(event: MouseEvent): void {
        this.mouseIsDown = false;

        const input = event.target;
        if (this.selectAfterMouseUp && input instanceof HTMLInputElement) {
            window.setTimeout(() => input.select());
        }
        this.selectAfterMouseUp = false;
    }

    protected updateTimePart(part: TimePart, event: Event): void {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;

        const rawValue = input.value.trim();
        const value = /^\d{1,2}$/.test(rawValue) ? Number(rawValue) : Number.NaN;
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

    protected submitTimePart(event: Event): void {
        event.preventDefault();

        const input = event.target;
        if (input instanceof HTMLInputElement) input.blur();
    }

    protected finishEditing(part: TimePart, event: Event): void {
        const input = event.target;
        if (input instanceof HTMLInputElement) input.value = this.valueFor(part);

        if (this.focusedTimePart() === part) {
            this.focusedTimePart.set(null);
            this.focusedValue.set(null);
        }
    }

    private valueFor(part: TimePart): string {
        if (part === "hours") return this.hour();
        if (part === "minutes") return this.minute();
        return this.second();
    }

    private pad(value: number): string {
        return String(value).padStart(2, "0");
    }
}

type TimePart = "hours" | "minutes" | "seconds";
