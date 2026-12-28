import { Component, computed, inject, input, signal } from "@angular/core";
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
    formatColorizeValue
} from "../../../features/map-view/colorize/colorize";
import { Button } from "../../components/button/button";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";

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
    protected readonly propertyOptions = computed(() =>
        this.currentPropertyType() === "category" ? CATEGORY_PROPERTIES : VALUE_PROPERTIES
    );
    protected readonly selectedProperty = computed(() => {
        const selection = this.colorize.selection();
        if (!selection) {
            return null;
        }

        return selection.kind === this.currentPropertyType() ? selection.property : undefined;
    });

    protected setPropertyType(propertyType: string): void {
        if (propertyType === "category" || propertyType === "value") {
            this.currentPropertyType.set(propertyType);
        }
    }

    protected selectProperty(property: string | null): void {
        if (property === null) {
            this.colorize.select(null);
            return;
        }

        if (this.currentPropertyType() === "category") {
            const option = CATEGORY_PROPERTIES.find((item) => item.key === property);
            if (option) {
                this.colorize.select({ kind: "category", property: option.key });
            }
            return;
        }

        const option = VALUE_PROPERTIES.find((item) => item.key === property);
        if (option) {
            this.colorize.select({ kind: "value", property: option.key });
        }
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
