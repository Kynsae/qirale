import { Component, inject } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/ui/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";
import { ModalHost } from "./features/modal-host/modal-host";
import { ModalManager } from "./shared/services/modal-manager";
import { LocationRequestModal } from "./shared/modals/location-request-modal/location-request-modal";

@Component({
    selector: "app-root",
    imports: [Dashboard, Tooltip, SatModelView, ModalHost],
    styleUrl: "./app.scss",
    templateUrl: "./app.html"
})
export class App {
    private readonly modalManager = inject(ModalManager);

    constructor() {
        void this.modalManager.open(LocationRequestModal);
    }
}
