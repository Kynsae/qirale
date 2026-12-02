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
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { filter, fromEvent } from "rxjs";

/**
 * Defines the modal inputs type.
 */
type ModalInputs = Record<string, unknown>;
/**
 * Defines the modal resolve type.
 */
type ModalResolve = (value: any) => void;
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

const DEFAULT_CLOSE_DELAY_MS = 200;
const DISMISSED_RESULT = Symbol("dismissed");

/**
 * Minimal contract exposed to modal components.
 *
 * Components receive this through dependency injection and can either resolve
 * the modal with a value or dismiss it without one.
 */
export abstract class ModalRef<Result = unknown> {
    public abstract readonly id: number;
    public abstract readonly canDismiss: boolean;

    /**
     * Closes the modal.
     * @param result - Optional result to pass to the modal.
     */
    public abstract close(result?: Result): void;

    /**
     * Dismisses the modal.
     */
    public abstract dismiss(): void;
}

/**
 * Describes the modal open options contract.
 */
export interface ModalOpenOptions {
    /**
     * Requires the modal component to call `ModalRef.close(value)` to close.
     * Dismissal, Escape, and manager-level close/dismiss calls are ignored.
     */
    closeOnlyFromModal?: boolean;

    /**
     * Time to keep the modal mounted after `isOpen` flips to `false`.
     *
     * This should match the close animation duration used by the modal shell.
     */
    closeDelayMs?: number;
}

/**
 * Read-only shape consumed by the modal host.
 *
 * The host renders `component` with `outletInputs` and uses `isOpen` to drive
 * entry and exit animations without knowing modal internals.
 */
export interface ManagedModalInstance {
    id: number;
    component: Type<unknown>;
    isOpen: Signal<boolean>;
    outletInputs: Signal<ModalInputs>;
    injector: Injector;
}

/**
 * Describes the stored modal instance contract.
 */
interface StoredModalInstance extends ManagedModalInstance {
    isOpen: WritableSignal<boolean>;
    isClosing: boolean;
    inputs: ModalInputs;
    closeOnlyFromModal: boolean;
    closeDelayMs: number;
    pendingResult: unknown;
    openTimer: OpenTimer | null;
    closeTimer: CloseTimer | null;
    resolve: ModalResolve;
}

/**
 * Concrete `ModalRef` injected into dynamically created modal components.
 *
 * It delegates lifecycle changes back into the manager so modal content never
 * mutates the stack directly.
 */
class ManagedModalRef<Result = unknown> extends ModalRef<Result> {
    /**
     * Initializes the component.
     * @param id - Identifier of the target item.
     * @param canDismiss - Whether dismissal is enabled for the modal.
     * @param closeModal - Value for close modal.
     * @param dismissModal - Value for dismiss modal.
     */
    public constructor(
        public readonly id: number,
        public readonly canDismiss: boolean,
        private readonly closeModal: (id: number, result?: Result) => void,
        private readonly dismissModal: (id: number) => void
    ) {
        super();
    }

    /**
     * Closes the modal.
     * @param result - Optional result to pass to the modal.
     */
    public close(result?: Result): void {
        this.closeModal(this.id, result);
    }

    /**
     * Dismisses the modal.
     */
    public dismiss(): void {
        this.dismissModal(this.id);
    }
}

/**
 * Central registry for dynamic modals.
 *
 * Lifecycle:
 * - `open()` mounts a modal with `isOpen = false`
 * - `scheduleOpen()` flips `isOpen` on the next paint so entry transitions run
 * pressing `Escape` dismisses the top-most modal unless it is configured to
 * close only through its own `ModalRef.close()`
 * - `beginRemoval()` flips `isOpen` back to `false` and waits for the close delay
 * - `finalizeRemoval()` unmounts the modal and resolves the caller's promise
 */
@Injectable({
    providedIn: "root"
})
export class ModalManager {
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly destroyRef = inject(DestroyRef);

    public readonly modals = signal<ManagedModalInstance[]>([]);

    private nextId = 0;

    /**
     * Initializes the component.
     */
    public constructor() {
        fromEvent<KeyboardEvent>(this.document, "keydown")
            .pipe(
                filter((event) => event.key === "Escape" && !event.repeat),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe(() => {
                if (this.getTopModal()) {
                    this.dismissTop();
                }
            });

        this.destroyRef.onDestroy(() => {
            for (const modal of this.modals() as StoredModalInstance[]) {
                this.clearOpenTimer(modal);
                this.clearCloseTimer(modal);
            }
        });
    }

    /**
     * Opens a component as a managed modal and resolves when it closes.
     *
     * `null` is reserved for dismissals. Any explicit close value is passed
     * through as the resolved promise result.
     * @param component - Value for component.
     * @param inputs - Value for inputs.
     * @param options - Options for the operation.
     * @returns A promise that resolves with the close result or `null` when dismissed.
     */
    public open<R = unknown, C = unknown, I extends ModalInputs = ModalInputs>(
        component: Type<C>,
        inputs?: I,
        options?: ModalOpenOptions
    ): Promise<R | null> {
        return new Promise<R | null>((resolve) => {
            const id = ++this.nextId;
            const isOpen = signal(false);
            const closeOnlyFromModal = options?.closeOnlyFromModal ?? false;

            const modal: StoredModalInstance = {
                id,
                component,
                isOpen,
                // Expose a reactive input bag to `NgComponentOutlet`, including the live
                // open state that modal shells bind to for CSS transitions.
                outletInputs: computed(() => ({
                    ...modal.inputs,
                    isOpen: isOpen()
                })),
                inputs: inputs ?? {},
                closeOnlyFromModal,
                closeDelayMs: options?.closeDelayMs ?? DEFAULT_CLOSE_DELAY_MS,
                isClosing: false,
                pendingResult: DISMISSED_RESULT,
                openTimer: null,
                closeTimer: null,
                injector: Injector.create({
                    providers: [
                        {
                            provide: ModalRef,
                            useValue: new ManagedModalRef<R>(
                                id,
                                !closeOnlyFromModal,
                                (modalId, result) => this.beginCloseById(modalId, result, true),
                                (modalId) => this.beginDismissById(modalId)
                            )
                        }
                    ],
                    parent: this.injector
                }),
                resolve
            };

            this.modals.update((stack) => [...stack, modal]);
            this.scheduleOpen(modal);
        });
    }

    /**
     * Handles close top.
     * @param result - Result to pass to the modal.
     */
    public closeTop(result?: unknown): void {
        const topModal = this.getTopModal();

        if (!topModal) {
            return;
        }

        this.beginCloseById(topModal.id, result);
    }

    /**
     * Dismisses top.
     */
    public dismissTop(): void {
        const topModal = this.getTopModal();

        if (!topModal) {
            return;
        }

        this.beginDismissById(topModal.id);
    }

    /**
     * Begins close by id.
     * @param id - Identifier of the target item.
     * @param result - Result to pass to the modal.
     */
    private beginCloseById(id: number, result: unknown, fromModalComponent = false): void {
        const modal = this.findModal(id);

        if (!modal || (modal.closeOnlyFromModal && !fromModalComponent)) {
            return;
        }

        this.beginRemoval(modal, result);
    }

    /**
     * Begins dismiss by id.
     * @param id - Identifier of the target item.
     */
    private beginDismissById(id: number): void {
        const modal = this.findModal(id);

        if (!modal || modal.closeOnlyFromModal) {
            return;
        }

        this.beginRemoval(modal, DISMISSED_RESULT);
    }

    /**
     * Starts the closing sequence exactly once.
     *
     * The modal remains mounted until the close timer completes so exit
     * animations can finish before the component is removed.
     * @param modal - Value for modal.
     * @param result - Result to pass to the modal.
     */
    private beginRemoval(modal: StoredModalInstance, result: unknown): void {
        if (modal.isClosing) {
            return;
        }

        modal.isClosing = true;
        modal.pendingResult = result;
        this.clearOpenTimer(modal);
        modal.isOpen.set(false);
        modal.closeTimer = setTimeout(() => this.finalizeRemoval(modal.id), modal.closeDelayMs);
    }

    /**
     * Defers `isOpen = true` to the next paint tick.
     *
     * Mounting first with `isOpen = false` gives the browser a stable pre-open
     * state, which makes CSS entry transitions reliable.
     * @param modal - Value for modal.
     */
    private scheduleOpen(modal: StoredModalInstance): void {
        if (typeof requestAnimationFrame === "function") {
            const handle = requestAnimationFrame(() => {
                modal.openTimer = null;

                if (modal.isClosing) {
                    return;
                }

                modal.isOpen.set(true);
            });

            modal.openTimer = { kind: "animation-frame", handle };
            return;
        }

        const handle = setTimeout(() => {
            modal.openTimer = null;

            if (modal.isClosing) {
                return;
            }

            modal.isOpen.set(true);
        }, 0);

        modal.openTimer = { kind: "timeout", handle };
    }

    /**
     * Removes the modal from the stack and settles the caller's promise.
     * @param id - Identifier of the target item.
     */
    private finalizeRemoval(id: number): void {
        const modal = this.removeModal(id);

        if (!modal) {
            return;
        }

        if (modal.pendingResult === DISMISSED_RESULT || modal.pendingResult === undefined) {
            modal.resolve(null);
            return;
        }

        modal.resolve(modal.pendingResult);
    }

    /**
     * Finds modal.
     * @param id - Identifier of the target item.
     * @returns The requested modal.
     */
    private findModal(id: number): StoredModalInstance | null {
        const modal = this.modals().find((item) => item.id === id) as
            StoredModalInstance | undefined;

        return modal ?? null;
    }

    /**
     * Removes a modal from the rendered stack and cancels any outstanding timers.
     * @param id - Identifier of the target item.
     * @returns The removed modal, or `null` if it was not in the stack.
     */
    private removeModal(id: number): StoredModalInstance | null {
        const stack = this.modals();
        const modal = stack.find((item) => item.id === id) as StoredModalInstance | undefined;

        if (!modal) {
            return null;
        }

        this.clearOpenTimer(modal);
        this.clearCloseTimer(modal);

        this.modals.set(stack.filter((item) => item.id !== id));
        return modal;
    }

    /**
     * Returns top modal.
     * @returns The requested top modal.
     */
    private getTopModal(): StoredModalInstance | null {
        const stack = this.modals();
        const topModal = stack[stack.length - 1];

        return (topModal as StoredModalInstance | undefined) ?? null;
    }

    /**
     * Clears the delayed open task used to trigger entry animations.
     * @param modal - Value for modal.
     */
    private clearOpenTimer(modal: StoredModalInstance): void {
        if (!modal.openTimer) {
            return;
        }

        if (modal.openTimer.kind === "animation-frame") {
            cancelAnimationFrame(modal.openTimer.handle);
        } else {
            clearTimeout(modal.openTimer.handle);
        }

        modal.openTimer = null;
    }

    /**
     * Clears the delayed removal task used to wait for exit animations.
     * @param modal - Value for modal.
     */
    private clearCloseTimer(modal: StoredModalInstance): void {
        if (!modal.closeTimer) {
            return;
        }

        clearTimeout(modal.closeTimer);
        modal.closeTimer = null;
    }
}
