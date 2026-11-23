import { Component, inject, input } from "@angular/core";
import { SVGViewer } from "../../ui/icon/svg-viewer";
import { ModalRef } from "../../services/modal-manager";

/**
 * Global shell for modals. Read docs/modal-readme.md for more information.
 */
@Component({
    selector: "app-base-modal",
    imports: [SVGViewer],
    templateUrl: "./base-modal.html",
    styleUrl: "./base-modal.scss"
})
export class BaseModal {
    /** SERVICES */
    private readonly modalRef = inject<ModalRef<void>>(ModalRef);
    protected readonly canDismiss = this.modalRef.canDismiss;

    /** INPUTS */
    public readonly isOpen = input.required<boolean>();
    public readonly noPadding = input<boolean>(false);
    public readonly borderless = input<boolean>(false);
    public readonly closeIcon = input<boolean>(true);

    /**
     * Handles on close.
     */
    protected onClose(): void {
        if (!this.modalRef.canDismiss) {
            return;
        }

        this.modalRef.dismiss();
    }
}
