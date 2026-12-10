import { Component, inject, input, signal } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { ContextMenuRef } from "../../../core/services/context-menu-manager";
import { Slider } from "../../components/slider/slider";

@Component({
    imports: [
        BaseContextMenu,
        Slider
    ],
    selector: "app-orbit-prediction-menu",
    styleUrl: "./orbit-prediction-menu.scss",
    templateUrl: "./orbit-prediction-menu.html"
})
export class OrbitPredictionMenu {
    private readonly menuRef = inject<ContextMenuRef>(ContextMenuRef);

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    public readonly value = signal(0.5);
}
