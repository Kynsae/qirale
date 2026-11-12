import { Component, inject } from "@angular/core";
import { SatViewManager } from "./sat-view-manager";

@Component({
    imports: [],
    selector: "app-sat-model-view",
    styleUrl: "./sat-model-view.scss",
    templateUrl: "./sat-model-view.html"
})
export class SatModelView {
    /** SERVICES */
    private readonly satViewManager = inject(SatViewManager);

    /** SIGNALS */
    protected readonly isOpen = this.satViewManager.isOpen.asReadonly();
}
