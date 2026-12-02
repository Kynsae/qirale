import {
    Component,
    effect,
    ElementRef,
    input,
    model,
    output,
    signal,
    viewChild
} from "@angular/core";

/**
 * Defines the text input class.
 */
@Component({
    selector: "app-text-input",
    templateUrl: "./text-input.html",
    styleUrl: "./text-input.scss"
})
export class TextInput {
    /**
     * INPUTS
     */
    public readonly placeholder = input.required<string>();
    public readonly type = input<string>("text");
    public readonly errorMessage = input<string>();
    public readonly isError = input<boolean>(false);
    public readonly maxLength = input<number>();
    public readonly disabled = input<boolean>(false);
    public readonly autocomplete = input<string>();
    public readonly submitButton = input<boolean>(false);
    public readonly loading = input<boolean>(false);

    /**
     * OUTPUTS
     */
    public readonly submit = output<void>();

    /**
     * MODELS
     */
    public readonly value = model<string>("");

    /**
     * SIGNALS
     */
    private readonly inputElement = viewChild<ElementRef<HTMLInputElement>>("inputField");
    protected readonly isInitializing = signal<boolean>(true);

    /**
     * Creates a new text input instance.
     */
    constructor() {
        effect(() => {
            const element = this.inputElement()?.nativeElement;
            if (!element) return;

            const modelValue = this.value();

            // Do not rewrite the DOM after a user edit.
            if (element.value !== modelValue) {
                element.value = modelValue;
            }

            // Keep the initial value sync from animating the floating placeholder.
            if (this.isInitializing()) {
                requestAnimationFrame(() => this.isInitializing.set(false));
            }
        });
    }

    /**
     * Handles submit events.
     */
    protected onSubmit(): void {
        if (this.loading()) return;

        this.submit.emit();
    }

    /**
     * Handles input events.
     */
    protected onInput(element: HTMLInputElement): void {
        this.value.set(element.value);
    }
}
