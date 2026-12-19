import { Component, computed, HostListener, input, output, signal } from "@angular/core";

@Component({
    selector: "app-numeric-input",
    templateUrl: "./numeric-input.html",
    styleUrl: "./numeric-input.scss"
})
export class NumericInput {
    public readonly label = input.required<string>();
    public readonly value = input.required<number>();
    public readonly maxLength = input<number | null>(null);
    public readonly inputMode = input<"numeric" | "decimal">("numeric");
    public readonly allowDecimal = input(false);
    public readonly dragStep = input(1);
    public readonly pixelsPerStep = input(5);

    public readonly focused = output<void>();
    public readonly valueChange = output<number>();
    public readonly blurred = output<void>();

    protected readonly displayValue = computed(() => {
        let value = String(this.value());
        if (this.inputMode() === "decimal" && Number.isInteger(this.value())) {
            value += ".0";
        }
        const maxLength = this.maxLength();
        return maxLength === null ? value : value.padStart(maxLength, "0");
    });
    protected readonly isDragging = signal(false);

    private mouseIsDown = false;
    private selectAfterMouseUp = false;
    private lastInputValue = "";
    private dragPointerId: number | null = null;
    private dragStartX = 0;
    private dragStartValue = 0;

    protected beginMouseFocus(): void {
        this.mouseIsDown = true;
        this.selectAfterMouseUp = false;
    }

    protected focusInput(event: FocusEvent): void {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;

        this.lastInputValue = input.value;
        this.focused.emit();

        if (this.mouseIsDown) {
            this.selectAfterMouseUp = true;
        } else {
            window.setTimeout(() => input.select());
        }
    }

    protected finishMouseFocus(event: MouseEvent): void {
        this.mouseIsDown = false;

        const input = event.target;
        if (this.selectAfterMouseUp && input instanceof HTMLInputElement) {
            window.setTimeout(() => input.select());
        }
        this.selectAfterMouseUp = false;
    }

    protected submit(event: Event, input: HTMLInputElement): void {
        event.preventDefault();
        input.blur();
    }

    protected beginDrag(event: PointerEvent): void {
        if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;

        event.preventDefault();
        this.dragPointerId = event.pointerId;
        this.dragStartX = event.clientX;
        this.dragStartValue = this.value();
        this.isDragging.set(true);
        event.currentTarget.setPointerCapture(event.pointerId);
    }

    @HostListener("document:pointermove", ["$event"])
    protected updateDraggedValue(event: PointerEvent): void {
        if (event.pointerId !== this.dragPointerId) return;

        const delta = event.clientX - this.dragStartX;
        const steps = Math.trunc(delta / this.pixelsPerStep());
        const value = Number((this.dragStartValue + steps * this.dragStep()).toFixed(6));
        if (value !== this.value()) this.valueChange.emit(value);
    }

    @HostListener("document:pointerup", ["$event"])
    protected finishDrag(event: PointerEvent): void {
        if (event.pointerId !== this.dragPointerId) return;

        this.dragPointerId = null;
        this.isDragging.set(false);
        if (
            event.currentTarget instanceof HTMLElement &&
            event.currentTarget.hasPointerCapture(event.pointerId)
        ) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    }

    @HostListener("document:pointercancel", ["$event"])
    protected cancelDrag(event: PointerEvent): void {
        if (event.pointerId !== this.dragPointerId) return;

        this.dragPointerId = null;
        this.isDragging.set(false);
    }

    protected filterBeforeInput(event: InputEvent): void {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || event.data === null) return;

        if (/[^\d.,]/.test(event.data)) event.preventDefault();
    }

    protected filterPaste(event: ClipboardEvent): void {
        const pastedValue = event.clipboardData?.getData("text/plain");
        if (pastedValue && /[^\d.,]/.test(pastedValue)) event.preventDefault();
    }

    protected filterDrop(event: DragEvent): void {
        const droppedValue = event.dataTransfer?.getData("text/plain");
        if (droppedValue && /[^\d.,]/.test(droppedValue)) event.preventDefault();
    }

    protected filterInput(event: Event): void {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;

        const value = input.value;
        if (!/[^\d.,]/.test(value)) {
            this.lastInputValue = value;
            return;
        }

        const selectionStart = Math.min(
            input.selectionStart ?? this.lastInputValue.length,
            this.lastInputValue.length
        );
        input.value = this.lastInputValue;
        input.setSelectionRange(selectionStart, selectionStart);
    }

    protected changeValue(input: HTMLInputElement): void {
        const rawValue = input.value.trim().replace(",", ".");
        const isValidValue = this.allowDecimal()
            ? /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(rawValue)
            : /^\d+$/.test(rawValue);
        if (!isValidValue) return;

        const value = Number(rawValue);
        if (Number.isFinite(value)) this.valueChange.emit(value);
    }

    protected finishEditing(): void {
        this.blurred.emit();
    }
}
