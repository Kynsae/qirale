import { Component, computed, inject } from "@angular/core";
import { GlbModelViewer } from "../../shared/components/glb-model-viewer/glb-model-viewer";
import { publicAssetUrl } from "../../core/utils/public-asset-url";
import { resolveSatelliteModelSource } from "./satellite-model/satellite-model.asset";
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

    protected readonly isOpen = this.satViewManager.isOpen;
    protected readonly selectedSatellite = this.satViewManager.selectedSatellite;
    protected readonly modelSource = computed(() => {
        const source = resolveSatelliteModelSource(this.selectedSatellite());
        return source ? publicAssetUrl(source) : null;
    });

    /**
     * Closes the active menu.
     */
    protected close(): void {
        this.satViewManager.close();
    }
}
