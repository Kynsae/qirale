/**
 * Displays an icon.
 */

import { Component, computed, input } from "@angular/core";
import { SVGPath } from "../../../core/models/svg-path.model";
import { APP_ICONS, AppIconName } from "../../../core/constants/app-icons.data";

@Component({
	selector: "app-svg-viewer",
	templateUrl: "./svg-viewer.html",
	styleUrl: "./svg-viewer.scss"
})
export class SVGViewer {
	/** INPUTS */
	public readonly icon = input.required<AppIconName>();

	/** SIGNALS */
	protected readonly paths = computed<SVGPath[]>(() => APP_ICONS[this.icon()]);
}
