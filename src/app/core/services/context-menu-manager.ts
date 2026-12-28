import {
    computed,
    DestroyRef,
    DOCUMENT,
    Injector,
    inject,
    Injectable,
    Signal,
    signal,
    Type,
    WritableSignal
} from "@angular/core";
import { filter, fromEvent } from "rxjs";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { clamp } from "../utils/math";

/**
 * Defines the context menu inputs type.
 */
type ContextMenuInputs = Record<string, unknown>;
/**
 * Defines the context menu resolve type.
 */
type ContextMenuResolve = (value: unknown) => void;
/**
 * Defines the close timer type.
 */
type CloseTimer = ReturnType<typeof setTimeout>;
/**
 * Defines the open timer type.
 */
type OpenTimer =
    | { kind: "animation-frame"; handle: number }
    | { kind: "timeout"; handle: ReturnType<typeof setTimeout> };

const DEFAULT_CLOSE_DELAY_MS = 150;
const DISMISSED_RESULT = Symbol("dismissed");

/**
 * Defines the context menu position type.
 */
export type ContextMenuPosition = {
    x: number;
    y: number;
};

/**
 * Lists the available context menu vertical alignment values.
 */
export enum ContextMenuVerticalAlignment {
    TOP = "top",
    BOTTOM = "bottom"
}

/**
 * Lists the available context menu horizontal alignment values.
 */
export enum ContextMenuHorizontalAlignment {
    LEFT = "left",
    CENTER = "center",
    RIGHT = "right"
}

/**
 * Defines the context menu alignment type.
 */
export type ContextMenuAlignment = {
    vertical: ContextMenuVerticalAlignment;
    horizontal: ContextMenuHorizontalAlignment;
};

/**
 * Defines the context menu size type.
 */
export type ContextMenuSize = {
    width: number;
    height: number;
};

/**
 * Defines the context menu show options type.
 */
export type ContextMenuShowOptions<Inputs extends ContextMenuInputs = ContextMenuInputs> = {
    inputs?: Inputs;
    closeDelayMs?: number;
    verticalGapPx?: number;
};

/**
 * Contract exposed to dynamically rendered context-menu components.
 */
export abstract class ContextMenuRef<Result = unknown> {
    public abstract readonly id: number;
    /**
     * Closes the active menu.
     */
    public abstract close(result?: Result): void;
    /**
     * Dismisses the active menu.
     */
    public abstract dismiss(): void;
    /**
     * Sets size.
     */
    public abstract setSize(size: ContextMenuSize): void;
}

/**
 * State rendered by the context-menu host.
 */
export interface ManagedContextMenuInstance {
    id: number;
    component: Type<unknown>;
    isOpen: Signal<boolean>;
    outletInputs: Signal<ContextMenuInputs>;
    injector: Injector;
}

/**
 * Describes the stored context menu instance contract.
 */
interface StoredContextMenuInstance extends ManagedContextMenuInstance {
    isOpen: WritableSignal<boolean>;
    inputs: ContextMenuInputs;
    position: WritableSignal<ContextMenuPosition>;
    anchorPosition: ContextMenuPosition;
    alignment: ContextMenuAlignment;
    size: ContextMenuSize;
    verticalGapPx: number;
    closeDelayMs: number;
    isClosing: boolean;
    pendingResult: unknown;
    openTimer: OpenTimer | null;
    closeTimer: CloseTimer | null;
    resolve: ContextMenuResolve;
}

class ManagedContextMenuRef<Result = unknown> extends ContextMenuRef<Result> {
    /**
     * Creates a new managed context menu ref instance.
     */
    public constructor(
        public readonly id: number,
        private readonly closeMenu: (id: number, result?: Result) => void,
        private readonly dismissMenu: (id: number) => void,
        private readonly updateMenuSize: (id: number, size: ContextMenuSize) => void
    ) {
        super();
    }

    /**
     * Closes the active menu.
     */
    public close(result?: Result): void {
        this.closeMenu(this.id, result);
    }

    /**
     * Dismisses the active menu.
     */
    public dismiss(): void {
        this.dismissMenu(this.id);
    }

    /**
     * Sets size.
     */
    public setSize(size: ContextMenuSize): void {
        this.updateMenuSize(this.id, size);
    }
}

/**
 * Dynamically renders one context-menu component at a time and manages its lifecycle.
 */
@Injectable({
    providedIn: "root"
})
export class ContextMenuManager {
    /**
     * SERVICES
     */
    private readonly destroyRef = inject(DestroyRef);
    private readonly doc = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly viewport = this.doc.defaultView;
    private readonly DEFAULT_VERTICAL_GAP_PX = 8;

    /**
     * SIGNALS
     */
    private readonly _state = signal<StoredContextMenuInstance | null>(null);
    public readonly state = this._state.asReadonly();

    private nextId = 0;

    /**
     * Creates a new context menu manager instance.
     */
    public constructor() {
        fromEvent<KeyboardEvent>(this.doc, "keydown", { capture: true })
            .pipe(
                filter((event) => event.key === "Escape" && !event.repeat),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((event) => {
                if (this._state()?.isOpen()) {
                    event.preventDefault();
                    this.close();
                }
            });

        this.destroyRef.onDestroy(() => {
            const menu = this._state();
            if (menu) {
                this.clearOpenTimer(menu);
                this.clearCloseTimer(menu);
            }
        });
    }

    /**
     * Shows a component as a managed context menu and resolves when it closes.
     * Dismissal resolves to `null`; an explicit close result is passed through.
     * @param component - Component type to render.
     * @param x - The horizontal anchor position.
     * @param y - The vertical anchor position.
     * @param alignment - The side of the anchor where the menu is placed.
     * @param options - Component inputs, lifecycle options, and optional vertical gap.
     * @returns A promise that resolves with the close result or `null` when dismissed.
     */
    public show<
        Result = unknown,
        ComponentType = unknown,
        Inputs extends ContextMenuInputs = ContextMenuInputs
    >(
        component: Type<ComponentType>,
        x: number,
        y: number,
        alignment: ContextMenuAlignment,
        options: ContextMenuShowOptions<Inputs> = {}
    ): Promise<Result | null> {
        const currentMenu = this._state();
        if (currentMenu) {
            this.removeMenu(currentMenu, DISMISSED_RESULT);
        }

        return new Promise<Result | null>((resolve) => {
            const id = ++this.nextId;
            const isOpen = signal(false);
            const menu: StoredContextMenuInstance = {
                id,
                component,
                isOpen,
                outletInputs: computed(() => ({
                    ...menu.inputs,
                    ...menu.position(),
                    isOpen: isOpen()
                })),
                inputs: options.inputs ?? {},
                position: signal(
                    this.calculatePosition(
                        x,
                        y,
                        alignment,
                        { width: 0, height: 0 },
                        options.verticalGapPx ?? this.DEFAULT_VERTICAL_GAP_PX
                    )
                ),
                anchorPosition: { x, y },
                alignment,
                size: { width: 0, height: 0 },
                verticalGapPx: options.verticalGapPx ?? this.DEFAULT_VERTICAL_GAP_PX,
                closeDelayMs: options.closeDelayMs ?? DEFAULT_CLOSE_DELAY_MS,
                isClosing: false,
                pendingResult: DISMISSED_RESULT,
                openTimer: null,
                closeTimer: null,
                injector: Injector.create({
                    providers: [
                        {
                            provide: ContextMenuRef,
                            useValue: new ManagedContextMenuRef<Result>(
                                id,
                                (menuId, result) => this.beginCloseById(menuId, result),
                                (menuId) => this.beginDismissById(menuId),
                                (menuId, size) => this.updateMenuSize(menuId, size)
                            )
                        }
                    ],
                    parent: this.injector
                }),
                resolve: (value) => resolve(value as Result | null)
            };

            this._state.set(menu);
            this.scheduleOpen(menu);
        });
    }

    /**
     * Closes the context menu.
     */
    public close(): void {
        const menu = this._state();
        if (menu) {
            this.beginDismissById(menu.id);
        }
    }

    /**
     * Begins closing the menu with the given identifier.
     */
    private beginCloseById(id: number, result: unknown): void {
        const menu = this.findMenu(id);
        if (menu) {
            this.beginRemoval(menu, result);
        }
    }

    /**
     * Begins dismissing the menu with the given identifier.
     */
    private beginDismissById(id: number): void {
        const menu = this.findMenu(id);
        if (menu) {
            this.beginRemoval(menu, DISMISSED_RESULT);
        }
    }

    /**
     * Updates menu size.
     */
    private updateMenuSize(id: number, size: ContextMenuSize): void {
        const menu = this.findMenu(id);
        if (!menu || (menu.size.width === size.width && menu.size.height === size.height)) {
            return;
        }

        menu.size = size;
        menu.position.set(
            this.calculatePosition(
                menu.anchorPosition.x,
                menu.anchorPosition.y,
                menu.alignment,
                size,
                menu.verticalGapPx
            )
        );
    }

    /**
     * Calculates position.
     */
    private calculatePosition(
        anchorX: number,
        anchorY: number,
        alignment: ContextMenuAlignment,
        size: ContextMenuSize,
        verticalGapPx: number
    ): ContextMenuPosition {
        const margin = 13;
        let x = anchorX;
        switch (alignment.horizontal) {
            case ContextMenuHorizontalAlignment.LEFT:
                x = anchorX;
                break;
            case ContextMenuHorizontalAlignment.CENTER:
                x = anchorX - size.width / 2;
                break;
            case ContextMenuHorizontalAlignment.RIGHT:
                x = anchorX - size.width;
                break;
        }
        const y =
            alignment.vertical === ContextMenuVerticalAlignment.TOP
                ? anchorY - size.height - verticalGapPx
                : anchorY + verticalGapPx;

        return {
            x: clamp(x, margin, (this.viewport?.innerWidth ?? 0) - size.width - margin),
            y: clamp(y, margin, (this.viewport?.innerHeight ?? 0) - size.height - margin)
        };
    }

    /**
     * Starts removing the active menu.
     */
    private beginRemoval(menu: StoredContextMenuInstance, result: unknown): void {
        if (menu.isClosing) {
            return;
        }

        menu.isClosing = true;
        menu.pendingResult = result;
        this.clearOpenTimer(menu);
        menu.isOpen.set(false);
        menu.closeTimer = setTimeout(() => this.finalizeRemoval(menu.id), menu.closeDelayMs);
    }

    /**
     * Schedules the menu to open after the current transition.
     */
    private scheduleOpen(menu: StoredContextMenuInstance): void {
        if (typeof requestAnimationFrame === "function") {
            const handle = requestAnimationFrame(() => {
                menu.openTimer = null;
                if (!menu.isClosing) {
                    menu.isOpen.set(true);
                }
            });

            menu.openTimer = { kind: "animation-frame", handle };
            return;
        }

        const handle = setTimeout(() => {
            menu.openTimer = null;
            if (!menu.isClosing) {
                menu.isOpen.set(true);
            }
        }, 0);

        menu.openTimer = { kind: "timeout", handle };
    }

    /**
     * Finds menu.
     */
    private findMenu(id: number): StoredContextMenuInstance | null {
        const menu = this._state();
        return menu?.id === id ? menu : null;
    }

    /**
     * Removes the menu after its close transition finishes.
     */
    private finalizeRemoval(id: number): void {
        const menu = this.findMenu(id);
        if (!menu) {
            return;
        }

        this.clearOpenTimer(menu);
        this.clearCloseTimer(menu);
        this._state.set(null);
        menu.resolve(
            menu.pendingResult === DISMISSED_RESULT || menu.pendingResult === undefined
                ? null
                : menu.pendingResult
        );
    }

    /**
     * Removes menu.
     */
    private removeMenu(menu: StoredContextMenuInstance, result: unknown): void {
        this.clearOpenTimer(menu);
        this.clearCloseTimer(menu);
        if (this._state()?.id === menu.id) {
            this._state.set(null);
        }
        menu.resolve(result === DISMISSED_RESULT ? null : result);
    }

    /**
     * Clears open timer.
     */
    private clearOpenTimer(menu: StoredContextMenuInstance): void {
        if (!menu.openTimer) {
            return;
        }

        if (menu.openTimer.kind === "animation-frame") {
            cancelAnimationFrame(menu.openTimer.handle);
        } else {
            clearTimeout(menu.openTimer.handle);
        }

        menu.openTimer = null;
    }

    /**
     * Clears close timer.
     */
    private clearCloseTimer(menu: StoredContextMenuInstance): void {
        if (!menu.closeTimer) {
            return;
        }

        clearTimeout(menu.closeTimer);
        menu.closeTimer = null;
    }
}
