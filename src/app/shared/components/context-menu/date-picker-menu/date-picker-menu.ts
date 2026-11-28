import { Component, input } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";

@Component({
    selector: "app-date-picker-menu",
    imports: [BaseContextMenu],
    templateUrl: "./date-picker-menu.html"
})
export class DatePickerMenu {
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();
    public readonly align = input.required<"left" | "right">();
}
