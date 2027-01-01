import { Component, inject, input, signal } from "@angular/core";
import { BaseModal } from "../base-modal/base-modal";
import { ModalRef } from "../../../core/services/modal-manager";
import { Button } from "../../components/button/button";
import { SVGViewer } from "../../components/icon/svg-viewer";
import { TextInput } from "../../components/text-input/text-input";
import { AppStatusManager } from "../../../core/services/app-status-manager";
import { ResponsiveManager } from "../../../core/services/responsive-manager";
import type { GPSCoordinates } from "../../../core/models/geo/gps-coordinates.model";

/**
 * Defines the modal views type.
 */
type ModalViews = "main" | "coordinate";

/**
 * Defines the location request modal class.
 */
@Component({
    imports: [BaseModal, Button, SVGViewer, TextInput],
    selector: "app-location-request-modal",
    styleUrl: "./location-request-modal.scss",
    templateUrl: "./location-request-modal.html"
})
export class LocationRequestModal {
    /**
     * CONSTANTS
     */
    private readonly TIMEOUT_MS: number = 800;

    /**
     * SERVICES
     */
    private readonly modalRef = inject<ModalRef<GPSCoordinates>>(ModalRef);
    private readonly appStatusManager = inject(AppStatusManager);
    protected readonly responsiveManager = inject(ResponsiveManager);

    /**
     * INPUTS
     */
    public readonly isOpen = input.required<boolean>();
    public readonly onAskLocation = input.required<() => Promise<GPSCoordinates>>();
    public readonly onSetLocation = input.required<(value: string) => Promise<GPSCoordinates>>();

    /**
     * VARIABLES
     */
    protected readonly isAskingLocation = signal<boolean>(false);
    protected readonly isSettingLocation = signal<boolean>(false);
    protected readonly manualCoordinates = signal("");
    protected readonly currentView = signal<ModalViews>("main");

    /**
     * Dismisses the dialog.
     */
    protected dismiss(): void {
        this.modalRef.dismiss();
    }

    /**
     * Switches to the requested view.
     */
    protected switchView(view: ModalViews): void {
        this.currentView.set(view);
    }

    /**
     * Requests the user location from the browser.
     */
    protected async askLocation(): Promise<void> {
        if (this.isAskingLocation()) return;
        this.isAskingLocation.set(true);

        await new Promise((resolve) => setTimeout(resolve, this.TIMEOUT_MS));

        try {
            const position = await this.onAskLocation()();
            this.modalRef.close(position);
        } catch {
            this.appStatusManager.show({
                type: "error",
                label: "Could not access your location. Try again."
            });
        }

        this.isAskingLocation.set(false);
    }

    /**
     * Saves the manually entered location.
     */
    protected async confirmManualLocation(): Promise<void> {
        if (this.isSettingLocation()) return;
        this.isSettingLocation.set(true);

        await new Promise((resolve) => setTimeout(resolve, this.TIMEOUT_MS));

        try {
            const position = await this.onSetLocation()(this.manualCoordinates());
            this.modalRef.close(position);
        } catch {
            this.appStatusManager.show({
                type: "error",
                label: "Enter valid latitude and longitude coordinates."
            });
        }

        this.isSettingLocation.set(false);
    }
}
