import { Component, computed, input } from "@angular/core";
import { SVGViewer } from "../icon/svg-viewer";
import { AppIconName } from "../../../core/constants/app-icons.data";
import { CircularLoader } from "../circular-loader/circular-loader";

/**
 * Defines the button type type.
 */
type ButtonType = "primary" | "secondary" | "accent" | "danger" | "warning" | "ghost";

/**
 * Defines the button class.
 */
@Component({
    selector: "app-button",
    imports: [SVGViewer, CircularLoader],
    templateUrl: "./button.html",
    styleUrl: "./button.scss"
})
export class Button {
    // Button variant type. See ButtonType.
    public readonly type = input.required<ButtonType>();

    // Define the padding based on the container depth.
    public readonly size = input<"default" | "compact">("default");

    // Icon name.
    public readonly icon = input<AppIconName>();

    // Icon alignment.
    public readonly iconAlign = input<"left" | "right">("left");

    // Show loading animation.
    public readonly loading = input<boolean>(false);

    // Makes the button non-clickable.
    public readonly disabled = input<boolean>(false);

    // The direction where the label disappear when loading.
    public readonly slideOrientation = input<"top" | "bottom" | "left" | "right">("top");

    // Behaviour of the button.
    public readonly behaviour = input<"activable" | null>();
    public readonly active = input<boolean>(false);

    // Define the depth the button. Change the border radius.
    public readonly depth = input<"0" | "1" | "2">("0");

    protected readonly buttonClasses = computed(() => ({
        button: true,
        [`button--${this.type()}`]: true,
        [`button--size-${this.size()}`]: true,
        [`button--depth-${this.depth()}`]: true,
        "button--loading": this.loading(),
        "button--disabled": this.disabled(),
        "button--activable": this.behaviour() === "activable" && !this.active()
    }));
}
