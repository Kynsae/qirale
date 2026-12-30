import { afterNextRender, Component, HostListener, inject } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/components/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";
import { ModalHost } from "./shared/modals/modal-host/modal-host";
import { StatusPill } from "./shared/components/status-pill/status-pill";
import { ContextMenuHost } from "./shared/context-menu/context-menu-host/context-menu-host";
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
    templateUrl: "./app.html"
})
export class App {
    private readonly appLoaderManager = inject(AppLoaderManager);

    public constructor() {
        this.appLoaderManager.configure([
            APP_LOAD_TASK_IDS.satelliteCatalog,
            APP_LOAD_TASK_IDS.mapAssets
        ]);

        afterNextRender(() => this.scrollSafariPageUnderStatusBar());
    }

    /**
     * Prevents the browser context menu from opening on the application.
     */
    @HostListener("document:contextmenu", ["$event"])
    private preventNativeContextMenu(event: MouseEvent): void {
        event.preventDefault();
    }

    /**
     * Starts a tall Safari phone page below the status bar so normal page content can paint behind it.
     */
    private scrollSafariPageUnderStatusBar(): void {
        if (
            !CSS.supports("-webkit-touch-callout", "none") ||
            !window.matchMedia("(display-mode: browser) and (max-width: 844px)").matches ||
            !window.matchMedia("(orientation: portrait)").matches ||
            window.screen.height < 780
        )
            return;

        const safeAreaTop = Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue("--safe-area-top")
        );
        const topInset = Math.max(60, Number.isFinite(safeAreaTop) ? safeAreaTop : 0);
        document.documentElement.style.setProperty("--safari-top-inset", `${topInset}px`);
        if (window.scrollY < topInset) window.scrollTo(0, topInset);
    }
}
