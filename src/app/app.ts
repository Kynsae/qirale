import { Component, HostListener, inject } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/components/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";
import { ModalHost } from "./shared/modals/modal-host/modal-host";
import { StatusPill } from "./shared/components/status-pill/status-pill";
import { ContextMenuHost } from "./shared/components/context-menu/context-menu-host/context-menu-host";
import { AppLoaderManager, APP_LOAD_TASK_IDS } from "./core/services/app-loader-manager";
import { SplashScreen } from "./features/splash-screen/splash-screen";

@Component({
    selector: "app-root",
    imports: [
        Dashboard,
        Tooltip,
        SatModelView,
        ModalHost,
        StatusPill,
        ContextMenuHost,
        SplashScreen
    ],
    styleUrl: "./app.scss",
    templateUrl: "./app.html"
})
export class App {
    private readonly appLoaderManager = inject(AppLoaderManager);

    constructor() {
        this.appLoaderManager.configure([
            { id: APP_LOAD_TASK_IDS.satelliteCatalog, label: "Satellite catalog", weight: 1 },
            { id: APP_LOAD_TASK_IDS.mapAssets, label: "Map assets", weight: 3 }
        ]);
    }

    @HostListener("document:contextmenu", ["$event"])
    private preventNativeContextMenu(event: MouseEvent): void {
        event.preventDefault();
    }
}
