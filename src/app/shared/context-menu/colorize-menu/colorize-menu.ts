import { Component, input, signal } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { DropdownInput } from "../../components/dropdown-input/dropdown-input";
import { SegmentButton } from "../../components/segment-button/segment-button";

@Component({
    imports: [
        BaseContextMenu,
        DropdownInput,
        SegmentButton
    ],
    selector: "app-colorize-menu",
    styleUrl: "./colorize-menu.scss",
    templateUrl: "./colorize-menu.html"
})
export class ColorizeMenu {
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    protected readonly PROPERTY_TYPES = ["category", "value"];
    protected readonly currentPropertyType = signal<string>("category");
}
