/**
 * Custom switch button.
 */

import { Component, model } from "@angular/core";

/**
 * Defines the switch button class.
 */
@Component({
    selector: "app-switch-button",
    templateUrl: "./switch-button.html",
    styleUrl: "./switch-button.scss"
})
export class SwitchButton {
    /**
     * MODELS
     */
    public readonly active = model<boolean>(false);

    /**
     * VARIABLES
     */
    private timeout: number | undefined = undefined;

    /**
     * Prevents toggling again while the switch transition is running.
     */
    protected changeActiveStatus(): void {
        if (this.timeout) return;

        this.active.set(!this.active());

        this.timeout = setTimeout(() => {
            clearTimeout(this.timeout);
            this.timeout = undefined;
        }, 200);
    }
}
