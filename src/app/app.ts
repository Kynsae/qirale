import { Component, HostListener, inject } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/ui/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";
import { ModalHost } from "./features/modal-host/modal-host";
import { StatusPill } from "./shared/ui/status-pill/status-pill";
import { ContextMenu } from "./shared/ui/context-menu/context-menu";
import { AppLoaderService, APP_LOAD_TASK_IDS } from "./shared/services/app-loader.service";
import { SplashScreen } from "./features/splash-screen/splash-screen";

@Component({
    selector: "app-root",
    imports: [Dashboard, Tooltip, SatModelView, ModalHost, StatusPill, ContextMenu, SplashScreen],
    styleUrl: "./app.scss",
    templateUrl: "./app.html"
})
export class App {
    private readonly appLoader = inject(AppLoaderService);

    constructor() {
        this.appLoader.configure([
            { id: APP_LOAD_TASK_IDS.satelliteCatalog, label: "Satellite catalog", weight: 1 },
            { id: APP_LOAD_TASK_IDS.mapAssets, label: "Map assets", weight: 3 }
        ]);
    }

    @HostListener("document:contextmenu", ["$event"])
    private preventNativeContextMenu(event: MouseEvent): void {
        event.preventDefault();
    }
}
