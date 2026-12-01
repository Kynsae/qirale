import { Component, computed, inject, input, signal } from "@angular/core";
import { SimulationClockManager } from "../../../core/services/simulation-clock-manager";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { SVGViewer } from "../../components/icon/svg-viewer";

@Component({
    selector: "app-date-picker-menu",
    imports: [BaseContextMenu, SVGViewer],
    styleUrl: "./date-picker-menu.scss",
    templateUrl: "./date-picker-menu.html"
})
export class DatePickerMenu {
    private readonly simulationClockManager = inject(SimulationClockManager);
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    private readonly initialDate = new Date(this.simulationClockManager.getCurrentTime());
    protected readonly displayedMonth = signal(
        new Date(Date.UTC(this.initialDate.getUTCFullYear(), this.initialDate.getUTCMonth(), 1))
    );
    private readonly selectedDate = signal(this.initialDate);
    protected readonly hasNavigated = signal(false);
    protected readonly navigationDirection = signal<"next" | "previous">("next");

    protected readonly monthLabel = computed(() => {
        const month = this.displayedMonth();

        return [
            {
                key: month.getTime(),
                text: new Intl.DateTimeFormat(undefined, {
                    month: "long",
                    timeZone: "UTC"
                }).format(month)
            }
        ];
    });
    protected readonly monthWidth = computed(() => this.monthLabel()[0].text.length);
    protected readonly year = computed(() => this.displayedMonth().getUTCFullYear());
    protected readonly yearLabel = computed(() => {
        const year = this.year();

        return [{ key: year, text: String(year) }];
    });
    protected readonly calendarDays = computed((): number[] => {
        const month = this.displayedMonth();
        const monthIndex = month.getUTCMonth();
        const daysInMonth = new Date(
            Date.UTC(month.getUTCFullYear(), monthIndex + 1, 0)
        ).getUTCDate();

        return Array.from({ length: daysInMonth }, (_, index) => index + 1);
    });
    protected readonly calendarView = computed(() => [
        {
            key: this.displayedMonth().getTime(),
            days: this.calendarDays()
        }
    ]);

    protected changeMonth(offset: number): void {
        const month = this.displayedMonth();
        this.hasNavigated.set(true);
        this.navigationDirection.set(offset > 0 ? "next" : "previous");
        this.displayedMonth.set(
            new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1))
        );
    }

    protected selectDay(day: number): void {
        const month = this.displayedMonth();
        const year = month.getUTCFullYear();
        const monthIndex = month.getUTCMonth();
        this.simulationClockManager.setDate(year, monthIndex, day);
        this.selectedDate.set(new Date(this.simulationClockManager.getCurrentTime()));
    }

    protected isSelected(day: number): boolean {
        const selectedDate = this.selectedDate();
        const month = this.displayedMonth();

        return (
            selectedDate.getUTCFullYear() === month.getUTCFullYear() &&
            selectedDate.getUTCMonth() === month.getUTCMonth() &&
            selectedDate.getUTCDate() === day
        );
    }

    protected dayLabel(day: number): string {
        const month = this.displayedMonth();

        return new Intl.DateTimeFormat(undefined, {
            dateStyle: "full",
            timeZone: "UTC"
        }).format(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), day)));
    }
}
