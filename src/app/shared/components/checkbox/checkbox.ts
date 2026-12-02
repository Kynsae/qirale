import { Component, input, model } from "@angular/core";

/**
 * Defines the checkbox class.
 */
@Component({
    selector: "app-checkbox",
    styleUrl: "./checkbox.scss",
    templateUrl: "./checkbox.html"
})
export class Checkbox {
    /**
     * MODELS
     */
    public readonly checked = model.required<boolean>();

    /**
     * INPUTS
     */
    public readonly partial = input(false);

    /**
     * Switch the checked status.
     */
    protected onClick(event: any): void {
        event.preventDefault();
        this.checked.set(!this.checked());
    }

    /**
     * Toggle the checkbox with the keyboard.
     */
    protected onKeydown(event: KeyboardEvent): void {
        if (event.code !== "Space") return;

        event.preventDefault();
        if (!event.repeat) this.onClick(event);
    }
}
