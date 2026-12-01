import { Component, input } from "@angular/core";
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

    public days = Array.from({ length: 30 }, (_, i) => i + 1);
}
