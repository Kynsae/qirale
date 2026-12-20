import {
    Component,
    ElementRef,
    HostListener,
    inject,
    input,
    signal,
    viewChild
} from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { SegmentButton } from "../../components/segment-button/segment-button";
import { DropdownInput } from "../../components/dropdown-input/dropdown-input";
import { GradientBar } from "../../components/gradient-bar/gradient-bar";
import { ColorizeStore } from "../../../features/map-view/colorize/colorize.store";
import { UserLocationManager } from "../../../core/services/user-location-manager";
import { ContextMenuRef } from "../../../core/services/context-menu-manager";
import {
    CATEGORY_PROPERTIES,
    GRADIENT_COLORS,
    VALUE_PROPERTIES,
    formatColorizeValue,
    type CategoryProperty,
    type ValueProperty
} from "../../../features/map-view/colorize/colorize";
import { Button } from "../../components/button/button";

@Component({
    imports: [BaseContextMenu, SegmentButton, DropdownInput, GradientBar, Button],
    selector: "app-colorize-menu",
    styleUrl: "./colorize-menu.scss",
    templateUrl: "./colorize-menu.html"
})
export class ColorizeMenu {
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    protected readonly colorize = inject(ColorizeStore);
    private readonly userLocation = inject(UserLocationManager);
    private readonly menuRef = inject(ContextMenuRef);
    protected readonly PROPERTY_TYPES = ["category", "value"];
    protected readonly CATEGORY_PROPERTIES = CATEGORY_PROPERTIES;
    protected readonly GRADIENT_COLORS = GRADIENT_COLORS;
    protected readonly VALUE_PROPERTIES = VALUE_PROPERTIES;
    protected readonly formatValue = formatColorizeValue;
    protected readonly formatCount = new Intl.NumberFormat("en").format;
    protected readonly currentPropertyType = signal(this.colorize.selection()?.kind ?? "category");
    protected readonly popupOpen = signal(false);
    protected readonly popupTop = signal<number | null>(null);
    protected readonly popupBottom = signal<number | null>(null);
    protected readonly popupMaxHeight = signal(240);
    private readonly container = viewChild.required<ElementRef<HTMLElement>>("container");

    @HostListener("document:click")
    protected closePopup(): void {
        this.popupOpen.set(false);
    }

    protected setPropertyType(propertyType: string): void {
        if (propertyType === "category" || propertyType === "value") {
            this.currentPropertyType.set(propertyType);
            this.popupOpen.set(false);
        }
    }

    protected togglePopup(event: MouseEvent): void {
        event.stopPropagation();
        if (this.popupOpen()) {
            this.popupOpen.set(false);
            return;
        }
        const trigger = (event.currentTarget as HTMLElement).getBoundingClientRect();
        const container = this.container().nativeElement.getBoundingClientRect();
        const below = window.innerHeight - trigger.bottom - 13;
        const above = trigger.top - 13;
        if (below >= 180 || below >= above) {
            this.popupTop.set(trigger.bottom - container.top + 4);
            this.popupBottom.set(null);
            this.popupMaxHeight.set(Math.max(40, Math.min(280, below - 4)));
        } else {
            this.popupTop.set(null);
            this.popupBottom.set(container.bottom - trigger.top + 4);
            this.popupMaxHeight.set(Math.max(40, Math.min(280, above - 4)));
        }
        this.popupOpen.set(true);
    }

    protected selectCategory(property: CategoryProperty): void {
        this.colorize.select({ kind: "category", property });
        this.popupOpen.set(false);
    }

    protected selectValue(property: ValueProperty): void {
        this.colorize.select({ kind: "value", property });
        this.popupOpen.set(false);
    }

    protected clear(): void {
        this.colorize.select(null);
        this.popupOpen.set(false);
    }

    protected requestLocation(): void {
        this.menuRef.dismiss();
        void this.userLocation.getPosition();
    }

    protected selectedLabel(): string {
        const selection = this.colorize.selection();
        if (!selection || selection.kind !== this.currentPropertyType()) return "SELECT PROPERTY";
        const options = selection.kind === "category" ? CATEGORY_PROPERTIES : VALUE_PROPERTIES;
        return (
            options.find((option) => option.key === selection.property)?.label ?? "SELECT PROPERTY"
        );
    }
}
