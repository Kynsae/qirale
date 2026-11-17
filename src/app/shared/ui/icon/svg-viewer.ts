/**
 * Displays an icon.
 */

import { Component, computed, input } from "@angular/core";
import type { SVGPath } from "./svg-path.model";
import { APP_ICONS, type AppIconName } from "./app-icons.data";

@Component({
    selector: "app-svg-viewer",
    templateUrl: "./svg-viewer.html",
    styleUrl: "./svg-viewer.scss"
})
export class SVGViewer {
    /** INPUTS */
    public readonly icon = input.required<AppIconName>();
    public readonly fill = input<boolean>(false);

    /** SIGNALS */
    protected readonly paths = computed<SVGPath[]>(() => APP_ICONS[this.icon()]);
}
