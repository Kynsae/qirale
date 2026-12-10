import { Component, computed, input, model } from "@angular/core";

@Component({
    imports: [],
    selector: "app-slider",
    styleUrl: "./slider.scss",
    templateUrl: "./slider.html"
})
export class Slider {
    public readonly min = input(0);
    public readonly max = input(100);
    public readonly value = model<number>(45);
    protected readonly position = computed(() => {
        const min = this.min();
        const max = this.max();
        const value = Math.min(max, Math.max(min, this.value()));

        return max === min ? 0 : ((value - min) / (max - min)) * 100;
    });

    protected updateValue(event: Event): void {
        if (event.target instanceof HTMLInputElement) {
            this.value.set(Math.min(this.max(), Math.max(this.min(), event.target.valueAsNumber)));
        }
    }
}
