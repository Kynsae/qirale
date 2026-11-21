/**
 * Custom context menu. Must be used on app root and called only with the instructions below.
 *
 * USAGE: Inside the parent component:
 * - Declare a list of ContextMenuAction.
 * - Bind the (contextmenu) event to a function that calls contextMenuManager.open(..).
 */

import {
    afterRenderEffect,
    Component,
    computed,
    ElementRef,
    effect,
    HostListener,
    inject,
    signal,
    viewChild
} from "@angular/core";
import { SVGViewer } from "../icon/svg-viewer";
import { SwitchButton } from "../switch-button/switch-button";
import { ContextMenuAction } from "../../models/context-menu-action.model";
import { ContextMenuManager } from "../../services/context-menu-manager";
import type { ContextMenuConfig } from "../../models/context-menu-config.model";
import { clamp } from "../../utils/math";

@Component({
    selector: "app-context-menu",
    imports: [SVGViewer, SwitchButton],
    templateUrl: "./context-menu.html",
    styleUrl: "./context-menu.scss"
})
export class ContextMenu {
    /** ELEMENTS */
    private readonly menuElement = viewChild<ElementRef<HTMLElement>>("menu");

    /** CONSTANTS */
    private readonly MARGIN_PX: number = 13;

    /** SERVICES */
    private readonly contextMenuManager = inject(ContextMenuManager);

    /** SIGNALS */
    private readonly menuSize = signal({ width: 0, height: 0 });
    private readonly lastDisplayedState = signal<ContextMenuConfig | null>(null);
    protected readonly state = this.contextMenuManager.state;
    protected readonly displayedState = computed(() => this.state() ?? this.lastDisplayedState());

    /** COMPUTED */
    protected readonly isOpen = computed<boolean>(() => this.state() !== null);
    protected readonly position = computed<{ x: number; y: number }>(() => {
        const state = this.displayedState();

        if (!state) return { x: -200, y: -200 };

        const maxX: number = window.innerWidth - this.menuSize().width - this.MARGIN_PX;
        const maxY: number = window.innerHeight - this.menuSize().height - this.MARGIN_PX;

        let offset: number = 0;

        if (state.align === "right") {
            offset = this.menuSize().width;
        }

        return {
            x: clamp(state.x - offset, this.MARGIN_PX, maxX),
            y: clamp(state.y, this.MARGIN_PX, maxY)
        };
    });

    constructor() {
        effect(() => {
            const state = this.state();
            if (state) this.lastDisplayedState.set(state);
        });

        afterRenderEffect({
            earlyRead: () => {
                if (!this.state()) return null;

                const menu = this.menuElement()?.nativeElement;
                if (!menu) return null;

                const { width, height } = menu.getBoundingClientRect();
                return { width, height };
            },
            write: (layout) => {
                const size = layout();
                if (size) this.menuSize.set(size);
            }
        });
    }

    /**
     * Close the context menu if the window is resized.
     */
    @HostListener("window:resize")
    onResize(): void {
        this.close();
    }

    /**
     * Hides the context menu if the user click outside it.
     * @param event PointerEvent.
     */
    @HostListener("window:pointerup", ["$event"])
    onPointerDown(event: PointerEvent): void {
        const menu = this.menuElement()?.nativeElement;

        if (this.isOpen() && menu && !event.composedPath().includes(menu)) {
            this.close();
        }
    }

    /**
     * Handles on menu click.
     * @param action - The target menu action.
     */
    protected onMenuClick(action: ContextMenuAction): void {
        if (action.type === "toggle") {
            action.toggle();
            return;
        }

        this.close();
        action.action();
    }

    /**
     * Closes the context menu.
     */
    protected close(): void {
        this.contextMenuManager.close();
    }

    protected onTransitionEnd(event: TransitionEvent): void {
        if (
            event.target === event.currentTarget &&
            event.propertyName === "opacity" &&
            !this.state()
        ) {
            this.lastDisplayedState.set(null);
        }
    }

    /**
     * Prevents the native context menu when the custom one is open.
     * @param event - Event that triggered the action.
     */
    protected preventContextMenu(event: MouseEvent): void {
        event.preventDefault();
    }
}
