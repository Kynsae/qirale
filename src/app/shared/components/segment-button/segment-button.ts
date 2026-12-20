import { Component, computed, input, model } from "@angular/core";

@Component({
    imports: [],
    selector: "app-segment-button",
    styleUrl: "./segment-button.scss",
    templateUrl: "./segment-button.html"
})
export class SegmentButton {
    public readonly options = input.required<string[]>();
    public readonly activeOption = model.required<string>();
    public readonly activeIndex = computed(() => this.options().indexOf(this.activeOption()));

    public setActive(option: string): void {
        this.activeOption.set(option);
    }
}
