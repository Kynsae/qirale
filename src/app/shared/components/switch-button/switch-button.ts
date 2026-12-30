/**
 * Custom switch button.
 */

import { Component, input, model } from "@angular/core";

@Component({
	selector: "app-switch-button",
	templateUrl: "./switch-button.html",
	styleUrl: "./switch-button.scss"
})
export class SwitchButton {
	/** INPUTS */
	public readonly disabled = input<boolean>(false);

	/** MODELS */
	public readonly active = model<boolean>(false);

	/** VARIABLES */
	private timeout: number | undefined = undefined;

	/**
	 * Changes active status. Deny if SCSS transitions are still on.
	 */
	protected changeActiveStatus(): void {
		if (this.disabled() || this.timeout) return;

		this.active.set(!this.active());

		this.timeout = setTimeout(() => {
			clearTimeout(this.timeout);
			this.timeout = undefined;
		}, 200);
	}
}
