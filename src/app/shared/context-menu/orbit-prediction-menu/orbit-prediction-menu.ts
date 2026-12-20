import { Component, inject, input } from "@angular/core";
import { BaseContextMenu } from "../base-context-menu/base-context-menu";
import { ContextMenuRef } from "../../../core/services/context-menu-manager";
import { SatellitePositionStore } from "../../../features/map-view/state/satellite-position.store";
import {
    ORBIT_PREDICTION_MAX_REVOLUTIONS,
    ORBIT_PREDICTION_MIN_REVOLUTIONS
} from "../../../features/map-view/engine/orbit/satellite-position.model";
import { NumericInput } from "../../components/numeric-input/numeric-input";

@Component({
    imports: [BaseContextMenu, NumericInput],
    selector: "app-orbit-prediction-menu",
    styleUrl: "./orbit-prediction-menu.scss",
    templateUrl: "./orbit-prediction-menu.html"
})
export class OrbitPredictionMenu {
    private readonly menuRef = inject<ContextMenuRef>(ContextMenuRef);
    private readonly satellitePositions = inject(SatellitePositionStore);

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    protected readonly revolutions = this.satellitePositions.orbitRevolutions;
    protected readonly minRevolutions = ORBIT_PREDICTION_MIN_REVOLUTIONS;
    protected readonly maxRevolutions = ORBIT_PREDICTION_MAX_REVOLUTIONS;

    protected setRevolutions(value: number): void {
        this.satellitePositions.setOrbitRevolutions(value);
    }

    protected resetPrediction(): void {
        this.satellitePositions.setOrbitRevolutions(1.0);
        this.menuRef.close();
    }
}
