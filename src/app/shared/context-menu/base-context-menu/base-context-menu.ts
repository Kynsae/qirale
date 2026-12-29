import {
    afterRenderEffect,
    Component,
    DestroyRef,
    ElementRef,
    HostListener,
    inject,
    input,
    viewChild
} from "@angular/core";
import { ContextMenuRef } from "../../../core/services/context-menu-manager";

/**
 * Defines the base context menu class.
 */
@Component({
    selector: "app-base-context-menu",
    templateUrl: "./base-context-menu.html",
    styleUrl: "./base-context-menu.scss"
})
export class BaseContextMenu {
    private readonly menuElement = viewChild<ElementRef<HTMLElement>>("menu");
    private readonly menuRef = inject<ContextMenuRef>(ContextMenuRef);
    private readonly destroyRef = inject(DestroyRef);
    private resizeObserver: ResizeObserver | null = null;

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();
    public readonly width = input<number | null>(null);

    /**
     * Creates a new base context menu instance.
     */
    public constructor() {
        afterRenderEffect({
            earlyRead: () => {
                this.isOpen();
                this.x();
                this.y();

                const menu = this.menuElement()?.nativeElement;
                if (!menu) {
                    return null;
                }

                const { width, height } = menu.getBoundingClientRect();
                return { menu, width, height };
            },
            write: (layout) => {
                const size = layout();
                if (size) {
                    this.menuRef.setSize({ width: size.width, height: size.height });
                    this.observeMenuSize(size.menu);
                }
            }
        });

        this.destroyRef.onDestroy(() => this.resizeObserver?.disconnect());
    }

    /**
     * Handles resize events.
     */
    @HostListener("window:resize")
    protected onResize(): void {
        this.dismiss();
    }

    /**
     * Dismisses the active menu.
     */
    protected dismiss(): void {
        this.menuRef.dismiss();
    }

    /**
     * Prevents the browser context menu from opening on the canvas.
     */
    protected preventContextMenu(event: MouseEvent): void {
        event.preventDefault();
    }

    /**
     * Observes menu size changes to keep the context menu positioned correctly.
     */
    private observeMenuSize(menu: HTMLElement): void {
        if (this.resizeObserver || typeof ResizeObserver === "undefined") {
            return;
        }

        this.resizeObserver = new ResizeObserver(() => {
            const { width, height } = menu.getBoundingClientRect();
            this.menuRef.setSize({ width, height });
        });
        this.resizeObserver.observe(menu);
    }
}
