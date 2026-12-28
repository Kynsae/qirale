/**
 * Display app wide information to the user.
 *
 * USAGE:
 * Automatically opens when this function is called:
 * appStatusManager.show(params..);
 */

import {
    Component,
    effect,
    ElementRef,
    HostListener,
    inject,
    signal,
    viewChild
} from "@angular/core";
import { SVGViewer } from "../icon/svg-viewer";
import { AppStatusManager } from "../../../core/services/app-status-manager";

/**
 * Defines the status pill class.
 */
@Component({
    selector: "app-status-pill",
    imports: [SVGViewer],
    templateUrl: "./status-pill.html",
    styleUrl: "./status-pill.scss"
})
export class StatusPill {
    /**
     * ELEMENTS
     */
    private readonly pillElement = viewChild<ElementRef<HTMLElement>>("pill");

    /**
     * SERVICES
     */
    private readonly appStatus = inject(AppStatusManager);

    /**
     * SIGNALS
     */
    protected readonly status = this.appStatus.status;
    protected readonly isOpen = signal<boolean>(false);

    /**
     * Creates a new status pill instance.
     */
    public constructor() {
        effect(() => {
            this.isOpen.set(this.status() !== null);
        });
    }

    /**
     * Hides the context menu if the user click outside it.
     * @param event PointerEvent.
     */
    @HostListener("window:pointerup", ["$event"])
    protected onPointerDown(event: PointerEvent): void {
        const menu = this.pillElement()?.nativeElement;

        if (this.status() && menu && !event.composedPath().includes(menu)) {
            this.onClose();
        }
    }

    /**
     * Handles on close.
     */
    protected onClose(): void {
        this.isOpen.set(false);
    }
}
