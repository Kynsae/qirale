import { Component, inject, input } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { SimulationClockManager } from "../../../core/services/simulation-clock-manager";

@Component({
    imports: [BaseContextMenu],
    selector: "app-time-picker-menu",
    styleUrl: "./time-picker-menu.scss",
    templateUrl: "./time-picker-menu.html"
})
export class TimePickerMenu {
    private readonly simulationClockManager = inject(SimulationClockManager);
    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();
}
