import { Component, HostListener, inject } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/components/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";
import { ModalHost } from "./shared/modals/modal-host/modal-host";
import { StatusPill } from "./shared/components/status-pill/status-pill";
import { ContextMenuHost } from "./shared/context-menu/context-menu-host/context-menu-host";
import { AppLoaderManager, APP_LOAD_TASK_IDS } from "./core/services/app-loader-manager";
import { SplashScreen } from "./features/splash-screen/splash-screen";

/**
 * Defines the app class.
 */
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

    /**
     * Creates a new app instance.
     */
    constructor() {
        this.appLoaderManager.configure([
            APP_LOAD_TASK_IDS.satelliteCatalog,
            APP_LOAD_TASK_IDS.mapAssets
        ]);
    }

    /**
     * Prevents the browser context menu from opening on the application.
     */
    @HostListener("document:contextmenu", ["$event"])
    private preventNativeContextMenu(event: MouseEvent): void {
        event.preventDefault();
    }
}
