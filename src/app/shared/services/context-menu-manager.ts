import { DestroyRef, DOCUMENT, inject, Injectable, signal } from "@angular/core";
import { filter, fromEvent } from "rxjs";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ContextMenuConfig } from "../models/context-menu-config.model";
import { ContextMenuSection } from "../models/context-menu-section.model";

/**
 * Manages context-menu state and dismisses the open menu when Escape is pressed.
 */
@Injectable({
    providedIn: "root"
})
export class ContextMenuManager {
    /** SERVICES */
    private readonly destroyRef = inject(DestroyRef);
    private readonly doc = inject(DOCUMENT);

    /** SIGNALS */
    private readonly _state = signal<ContextMenuConfig | null>(null);
    public readonly state = this._state.asReadonly();

    constructor() {
        fromEvent<KeyboardEvent>(this.doc, "keydown", { capture: true })
            .pipe(
                filter((e) => e.key === "Escape"),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((event: KeyboardEvent) => {
                if (this._state()) {
                    event.preventDefault();
                    this._state.set(null);
                }
            });
    }

    /**
     * Opens the context menu.
     * @param x - Horizontal position in pixels.
     * @param y - Vertical position in pixels.
     * @param align - Horizontal alignment relative to the x position.
     * @param sections - Named sections and their actions displayed in the context menu.
     */
    public open(
        x: number,
        y: number,
        align: "left" | "right",
        sections: ContextMenuSection[]
    ): void {
        this._state.set({
            x,
            y,
            horizontalAlign: align,
            sections
        });
    }

    /**
     * Closes the context menu.
     */
    public close(): void {
        this._state.set(null);
    }
}
