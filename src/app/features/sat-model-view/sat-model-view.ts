import { Component, inject } from "@angular/core";
import { GlbModelViewer } from "../../shared/components/glb-model-viewer/glb-model-viewer";
import { SATELLITE_MODEL_SOURCE } from "./satellite-model/satellite-model.asset";
import { SatViewManager } from "./sat-view-manager";

/**
 * Provides the sat model view.
 */
@Component({
    imports: [GlbModelViewer],
    selector: "app-sat-model-view",
    styleUrl: "./sat-model-view.scss",
    templateUrl: "./sat-model-view.html"
})
export class SatModelView {
    /**
     * SERVICES
     */
    private readonly satViewManager = inject(SatViewManager);

    protected readonly isOpen = this.satViewManager.isOpen.asReadonly();
    protected readonly modelSource = SATELLITE_MODEL_SOURCE;

    /**
     * Closes the active menu.
     */
    protected close(): void {
        this.satViewManager.isOpen.set(false);
    }
}
