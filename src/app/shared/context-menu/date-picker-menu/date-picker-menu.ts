import { Component, computed, inject, input, signal } from "@angular/core";
import { SimulationClockManager } from "../../../core/services/simulation-clock-manager";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";

/**
 * Defines the date picker menu class.
 */
@Component({
    selector: "app-date-picker-menu",
    imports: [BaseContextMenu],
    styleUrl: "./date-picker-menu.scss",
    templateUrl: "./date-picker-menu.html"
})
export class DatePickerMenu {
    private readonly simulationClockManager = inject(SimulationClockManager);
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    private readonly currentDate = computed(
        () => new Date(this.simulationClockManager.currentTime())
    );
    protected readonly year = computed(() => this.padYear(this.currentDate().getUTCFullYear()));
    protected readonly month = computed(() => this.pad(this.currentDate().getUTCMonth() + 1));
    protected readonly day = computed(() => this.pad(this.currentDate().getUTCDate()));
    protected readonly formattedDate = computed(
        () => `${this.year()}-${this.month()}-${this.day()}`
    );

    private readonly focusedDatePart = signal<DatePart | null>(null);
    private readonly focusedValue = signal<string | null>(null);
    private mouseIsDown = false;
    private selectAfterMouseUp = false;
    protected readonly yearInput = computed(() =>
        this.focusedDatePart() === "year" ? (this.focusedValue() ?? this.year()) : this.year()
    );
    protected readonly monthInput = computed(() =>
        this.focusedDatePart() === "month" ? (this.focusedValue() ?? this.month()) : this.month()
    );
    protected readonly dayInput = computed(() =>
        this.focusedDatePart() === "day" ? (this.focusedValue() ?? this.day()) : this.day()
    );

    /**
     * Focuses date part.
     */
    protected focusDatePart(part: DatePart, event: FocusEvent): void {
        this.focusedDatePart.set(part);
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

    /**
     * Starts tracking mouse focus for the active interaction.
     */
    protected beginMouseFocus(): void {
        this.mouseIsDown = true;
        this.selectAfterMouseUp = false;
    }

    /**
     * Stops tracking mouse focus for the active interaction.
     */
    protected finishMouseFocus(event: MouseEvent): void {
        this.mouseIsDown = false;

        const input = event.target;
        if (this.selectAfterMouseUp && input instanceof HTMLInputElement) {
            window.setTimeout(() => input.select());
        }
        this.selectAfterMouseUp = false;
    }

    /**
     * Updates date part.
     */
    protected updateDatePart(part: DatePart, event: Event): void {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;

        const rawValue = input.value.trim();
        const maximumDigits = part === "year" ? 4 : 2;
        if (!new RegExp(`^\\d{1,${maximumDigits}}$`).test(rawValue)) return;

        const value = Number(rawValue);
        const date = new Date(this.simulationClockManager.getCurrentTime());
        let year = date.getUTCFullYear();
        let month = date.getUTCMonth();
        let day = date.getUTCDate();
        const minimumDate = shiftUtcYear(new Date(), -1);
        const maximumDate = shiftUtcYear(new Date(), 1);

        if (part === "year") {
            const yearRange = getAllowedYearRange(month, day, minimumDate, maximumDate);
            year = clamp(value, yearRange.minimum, yearRange.maximum);
            day = Math.min(day, daysInMonth(year, month));
        } else if (part === "month") {
            const monthRange = getAllowedMonthRange(year, day, minimumDate, maximumDate);
            month = clamp(value - 1, monthRange.minimum, monthRange.maximum);
            day = Math.min(day, daysInMonth(year, month));
        } else {
            const dayRange = getAllowedDayRange(year, month, minimumDate, maximumDate);
            const minimumDay = dayRange.minimum;
            const maximumDay = dayRange.maximum;
            day = clamp(value, minimumDay, maximumDay);
        }

        this.simulationClockManager.setDate(year, month, day);
    }

    /**
     * Applies the selected date part and updates the menu state.
     */
    protected submitDatePart(event: Event): void {
        event.preventDefault();

        const input = event.target;
        if (input instanceof HTMLInputElement) input.blur();
    }

    /**
     * Finishes editing and applies the current value.
     */
    protected finishEditing(part: DatePart, event: Event): void {
        const input = event.target;
        if (input instanceof HTMLInputElement) input.value = this.valueFor(part);

        if (this.focusedDatePart() === part) {
            this.focusedDatePart.set(null);
            this.focusedValue.set(null);
        }
    }

    /**
     * Returns the value associated with the requested key.
     */
    private valueFor(part: DatePart): string {
        if (part === "year") return this.year();
        if (part === "month") return this.month();
        return this.day();
    }

    /**
     * Pads a number to the requested width.
     */
    private pad(value: number): string {
        return String(value).padStart(2, "0");
    }

    /**
     * Formats a year with four digits.
     */
    private padYear(value: number): string {
        return String(value).padStart(4, "0");
    }
}

/**
 * Defines the date part type.
 */
type DatePart = "year" | "month" | "day";

/**
 * Returns the number of days in the requested month.
 */
function daysInMonth(year: number, month: number): number {
    const date = new Date(0);
    date.setUTCFullYear(year, month + 1, 0);
    return date.getUTCDate();
}

/**
 * Clamps a value between its minimum and maximum bounds.
 * @param value - Value to use for this operation.
 */
function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(value, maximum));
}

/**
 * Shifts a UTC timestamp by the requested number of years.
 * @param date - Date used by this operation.
 */
function shiftUtcYear(date: Date, years: number): Date {
    const shiftedDate = new Date(date);
    const month = shiftedDate.getUTCMonth();
    const day = shiftedDate.getUTCDate();
    const targetYear = shiftedDate.getUTCFullYear() + years;

    shiftedDate.setUTCDate(1);
    shiftedDate.setUTCFullYear(targetYear);
    shiftedDate.setUTCMonth(month);
    shiftedDate.setUTCDate(Math.min(day, daysInMonth(targetYear, month)));

    return shiftedDate;
}

/**
 * Returns allowed year range.
 */
function getAllowedYearRange(
    month: number,
    day: number,
    minimumDate: Date,
    maximumDate: Date
): { minimum: number; maximum: number } {
    let minimum = minimumDate.getUTCFullYear();
    let maximum = maximumDate.getUTCFullYear();

    if (isBeforeMonthAndDay(month, day, minimumDate)) minimum += 1;
    if (isAfterMonthAndDay(month, day, maximumDate)) maximum -= 1;

    return minimum <= maximum
        ? { minimum, maximum }
        : { minimum: minimumDate.getUTCFullYear(), maximum: maximumDate.getUTCFullYear() };
}

/**
 * Returns allowed month range.
 */
function getAllowedMonthRange(
    year: number,
    day: number,
    minimumDate: Date,
    maximumDate: Date
): { minimum: number; maximum: number } {
    let minimum = 0;
    let maximum = 11;

    if (year === minimumDate.getUTCFullYear()) {
        minimum = minimumDate.getUTCMonth();
        if (day < minimumDate.getUTCDate()) minimum += 1;
    }
    if (year === maximumDate.getUTCFullYear()) {
        maximum = maximumDate.getUTCMonth();
        if (day > maximumDate.getUTCDate()) maximum -= 1;
    }

    return minimum <= maximum ? { minimum, maximum } : { minimum: 0, maximum: 11 };
}

/**
 * Returns allowed day range.
 */
function getAllowedDayRange(
    year: number,
    month: number,
    minimumDate: Date,
    maximumDate: Date
): { minimum: number; maximum: number } {
    let minimum = 1;
    let maximum = daysInMonth(year, month);

    if (year === minimumDate.getUTCFullYear() && month === minimumDate.getUTCMonth()) {
        minimum = minimumDate.getUTCDate();
    }
    if (year === maximumDate.getUTCFullYear() && month === maximumDate.getUTCMonth()) {
        maximum = maximumDate.getUTCDate();
    }

    return minimum <= maximum
        ? { minimum, maximum }
        : { minimum: 1, maximum: daysInMonth(year, month) };
}

/**
 * Checks whether the date precedes the requested month and day.
 * @returns `true` when the condition holds; otherwise, `false`.
 */
function isBeforeMonthAndDay(month: number, day: number, boundary: Date): boolean {
    return (
        month < boundary.getUTCMonth() ||
        (month === boundary.getUTCMonth() && day < boundary.getUTCDate())
    );
}

/**
 * Checks whether the date follows the requested month and day.
 * @returns `true` when the condition holds; otherwise, `false`.
 */
function isAfterMonthAndDay(month: number, day: number, boundary: Date): boolean {
    return (
        month > boundary.getUTCMonth() ||
        (month === boundary.getUTCMonth() && day > boundary.getUTCDate())
    );
}
