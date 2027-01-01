import { afterNextRender, Component, HostListener, inject } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/components/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";
import { ModalHost } from "./shared/modals/modal-host/modal-host";
import { StatusPill } from "./shared/components/status-pill/status-pill";
import { ContextMenuHost } from "./shared/context-menu/context-menu-host/context-menu-host";
import { AppLoaderManager, APP_LOAD_TASK_IDS } from "./core/services/app-loader-manager";
import { SplashScreen } from "./features/splash-screen/splash-screen";

const KEYBOARD_VIEWPORT_INSET_THRESHOLD = 150;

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

        afterNextRender(() => this.initializeSafariViewport());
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
    private initializeSafariViewport(): void {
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
        const root = document.documentElement;
        root.style.setProperty("--safari-top-inset", `${topInset}px`);
        if (window.scrollY < topInset) window.scrollTo(0, topInset);

        const viewport = window.visualViewport;
        if (!viewport) return;

        let updateFrame = 0;
        const updateViewportInsets = (): void => {
            if (updateFrame !== 0) return;

            updateFrame = requestAnimationFrame(() => {
                updateFrame = 0;
                const safeAreaTop = Number.parseFloat(
                    getComputedStyle(root).getPropertyValue("--safe-area-top")
                );
                const safeAreaBottom = Number.parseFloat(
                    getComputedStyle(root).getPropertyValue("--safe-area-bottom")
                );
                const viewportBottomInset =
                    window.innerHeight - viewport.offsetTop - viewport.height;
                const activeElement = document.activeElement;
                const editableElementFocused =
                    activeElement instanceof HTMLElement &&
                    activeElement.matches(
                        "input, textarea, select, [contenteditable]:not([contenteditable='false'])"
                    );
                const keyboardIsOpen =
                    editableElementFocused &&
                    viewportBottomInset > KEYBOARD_VIEWPORT_INSET_THRESHOLD;
                const topPadding = Math.max(
                    topInset,
                    Number.isFinite(safeAreaTop) ? safeAreaTop : 0,
                    keyboardIsOpen ? 0 : viewport.offsetTop
                );
                const bottomPadding = Math.max(
                    Number.isFinite(safeAreaBottom) ? safeAreaBottom : 0,
                    keyboardIsOpen ? 0 : viewportBottomInset
                );

                if (!keyboardIsOpen) {
                    root.style.setProperty("--app-viewport-height", `${viewport.height}px`);
                }
                root.style.setProperty("--safari-controls-top-inset", `${topPadding}px`);
                root.style.setProperty("--safari-controls-bottom-inset", `${bottomPadding}px`);
                root.style.setProperty(
                    "--keyboard-inset",
                    `${keyboardIsOpen ? viewportBottomInset : 0}px`
                );
                root.style.setProperty(
                    "--safari-content-offset",
                    `${window.scrollY + viewport.offsetTop - topInset}px`
                );
                root.style.setProperty("--safari-page-scroll-offset", `${window.scrollY}px`);
            });
        };

        viewport.addEventListener("resize", updateViewportInsets);
        viewport.addEventListener("scroll", updateViewportInsets);
        document.addEventListener("focusin", updateViewportInsets);
        document.addEventListener("focusout", updateViewportInsets);
        window.addEventListener("resize", updateViewportInsets);
        window.addEventListener("scroll", updateViewportInsets);
        updateViewportInsets();
    }
}
