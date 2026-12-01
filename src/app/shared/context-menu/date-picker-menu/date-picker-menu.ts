import { Component, computed, input, signal } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { SVGViewer } from "../../components/icon/svg-viewer";

@Component({
    selector: "app-date-picker-menu",
    imports: [BaseContextMenu, SVGViewer],
    styleUrl: "./date-picker-menu.scss",
    templateUrl: "./date-picker-menu.html"
})
export class DatePickerMenu {
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    private readonly initialDate = new Date();
    protected readonly displayedMonth = signal(
        new Date(this.initialDate.getFullYear(), this.initialDate.getMonth(), 1)
    );
    private readonly selectedDate = signal(this.initialDate);
    protected readonly hasNavigated = signal(false);
    protected readonly navigationDirection = signal<"next" | "previous">("next");

    protected readonly monthLabel = computed(() => {
        const month = this.displayedMonth();

        return [
            {
                key: month.getTime(),
                text: new Intl.DateTimeFormat(undefined, { month: "long" }).format(month)
            }
        ];
    });
    protected readonly monthWidth = computed(() => this.monthLabel()[0].text.length);
    protected readonly year = computed(() => this.displayedMonth().getFullYear());
    protected readonly yearLabel = computed(() => {
        const year = this.year();

        return [{ key: year, text: String(year) }];
    });
    protected readonly calendarDays = computed((): number[] => {
        const month = this.displayedMonth();
        const monthIndex = month.getMonth();
        const daysInMonth = new Date(month.getFullYear(), monthIndex + 1, 0).getDate();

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
        this.displayedMonth.set(new Date(month.getFullYear(), month.getMonth() + offset, 1));
    }

    protected selectDay(day: number): void {
        const month = this.displayedMonth();
        this.selectedDate.set(new Date(month.getFullYear(), month.getMonth(), day));
    }

    protected isSelected(day: number): boolean {
        const selectedDate = this.selectedDate();
        const month = this.displayedMonth();

        return (
            selectedDate.getFullYear() === month.getFullYear() &&
            selectedDate.getMonth() === month.getMonth() &&
            selectedDate.getDate() === day
        );
    }

    protected dayLabel(day: number): string {
        const month = this.displayedMonth();

        return new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(
            new Date(month.getFullYear(), month.getMonth(), day)
        );
    }
}
