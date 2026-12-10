/**
 * Displays an icon.
 */

import { Component, computed, input } from "@angular/core";
import type { SVGPath } from "../../../core/models/icon/svg-path.model";
import { APP_ICONS, type AppIconName } from "../../../core/constants/app-icons.data";

/**
 * Defines the svg viewer class.
 */
@Component({
    selector: "app-svg-viewer",
    templateUrl: "./svg-viewer.html",
    styleUrl: "./svg-viewer.scss"
})
export class SVGViewer {
    /**
     * INPUTS
     */
    public readonly icon = input.required<AppIconName>();
    /**
     * Use true to inherit the host fill (currentColor by default) or pass a color to force it.
     */
    public readonly fill = input<boolean | string>(false);

    /**
     * SIGNALS
     */
    protected readonly paths = computed<SVGPath[]>(() => APP_ICONS[this.icon()]);
    protected readonly fillColor = computed(() => {
        const fill = this.fill();
        if (fill === true) return "inherit";
        if (typeof fill === "string") return fill;
        return null;
    });
}
