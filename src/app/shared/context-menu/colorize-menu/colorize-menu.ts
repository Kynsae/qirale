import {
    afterRenderEffect,
    Component,
    ElementRef,
    input,
    signal,
    viewChildren
} from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { SegmentButton } from "../../components/segment-button/segment-button";
import { DropdownInput } from "../../components/dropdown-input/dropdown-input";

@Component({
    imports: [
        BaseContextMenu,
        SegmentButton,
        DropdownInput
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
    protected readonly activeViewHeight = signal(0);

    private readonly propertyViews = viewChildren<ElementRef<HTMLElement>>("propertyView");

    constructor() {
        afterRenderEffect({
            earlyRead: () => {
                const activeIndex = this.PROPERTY_TYPES.indexOf(this.currentPropertyType());
                return this.propertyViews()[activeIndex]?.nativeElement.offsetHeight ?? 0;
            },
            write: (height) => this.activeViewHeight.set(height())
        });
    }

    protected setPropertyType(propertyType: string): void {
        this.currentPropertyType.set(propertyType);
    }
}
