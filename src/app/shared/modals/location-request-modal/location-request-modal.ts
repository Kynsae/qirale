import { Component, inject, input, signal } from "@angular/core";
import { BaseModal } from "../base-modal/base-modal";
import { ModalRef } from "../../services/modal-manager";
import { Button } from "../../ui/button/button";
import { SVGViewer } from "../../ui/icon/svg-viewer";
import { TextInput } from "../../ui/text-input/text-input";
import { UserLocationService } from "../../services/user-location.service";
import { AppStatusManager } from "../../ui/status-pill/app-status-manager";
import type { GPSCoordinates } from "../../models/gps-coordinates.model";

type ModalViews = "main" | "coordinate";

@Component({
    imports: [BaseModal, Button, SVGViewer, TextInput],
    selector: "app-location-request-modal",
    styleUrl: "./location-request-modal.scss",
    templateUrl: "./location-request-modal.html"
})
export class LocationRequestModal {
	/** SERVICES */
	private readonly modalRef = inject<ModalRef<GPSCoordinates>>(ModalRef);
	private readonly locationService = inject(UserLocationService);
	private readonly appStatusManager = inject(AppStatusManager);

	/** INPUTS */
	public readonly isOpen = input.required<boolean>();

	/** VARIABLES */
	protected readonly isRequestingLocation = signal<boolean>(false);
	protected readonly locationError = signal<string | null>(null);
	protected readonly manualCoordinates = signal("");
	protected readonly currentView = signal<ModalViews>("main");

	/**
	 * Dismisses the dialog.
	 */
	protected dismiss(): void {
		this.modalRef.dismiss();
	}

	protected switchView(view: ModalViews): void {
		this.locationError.set(null);
		this.currentView.set(view);
	}

	protected async askLocation(): Promise<void> {
		if (this.isRequestingLocation()) return;

		this.locationError.set(null);
		this.isRequestingLocation.set(true);

		await new Promise(resolve => setTimeout(resolve, 500));

		try {
			const position = await this.locationService.setLocationFromBrowser();
			this.modalRef.close(position);
		} catch {
			this.appStatusManager.show({ type: "error", label: "Could not access your location. Try again." })
		}

		this.isRequestingLocation.set(false);
	}

	protected confirmManualLocation(): void {
		this.locationError.set(null);

		try {
			const position = this.locationService.setManualLocation(this.manualCoordinates());
			this.modalRef.close(position);
		} catch (error) {
			this.locationError.set(
				error instanceof Error ? error.message : "Enter valid latitude and longitude coordinates."
			);
		}
	}
}
