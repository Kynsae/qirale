import { Component, inject, input, signal } from "@angular/core";
import { BaseModal } from "../base-modal/base-modal";
import { ModalRef } from "../../services/modal-manager";
import { Button } from "../../ui/button/button";
import { SVGViewer } from "../../ui/icon/svg-viewer";

type ModalViews = "main" | "coordinate";

@Component({
    imports: [BaseModal, Button, SVGViewer],
    selector: "app-location-request-modal",
    styleUrl: "./location-request-modal.scss",
    templateUrl: "./location-request-modal.html"
})
export class LocationRequestModal {
	/** SERVICES */
	private readonly modalRef = inject<ModalRef<boolean>>(ModalRef);

	/** INPUTS */
	public readonly onSubmit = input.required<() => Promise<boolean>>();
	public readonly isOpen = input.required<boolean>();

	/** VARIABLES */
	protected readonly isLoading = signal(false);
	protected readonly currentView = signal<ModalViews>("main");

	/**
	 * Dismisses the dialog.
	 */
	protected dismiss(): void {
		this.modalRef.dismiss();
	}

	protected switchView(view: ModalViews): void {
		this.currentView.set(view);
	}

	/**
	 * Runs the confirm action.
	 * @returns A promise that resolves when the operation completes.
	 */
	protected async submit(): Promise<void> {
		if (this.isLoading()) return;

		this.isLoading.set(true);

		if (!(await this.onSubmit()())) {
			this.isLoading.set(false);
			return;
		}

		this.modalRef.close(true);
	}
}
