/**
 * Renders the active modals managed by `ModalManager`.
 *
 * Each modal is created dynamically with its inputs and injector, while the
 * manager controls its lifecycle and open state.
 */

import { NgComponentOutlet } from "@angular/common";
import { Component, inject } from "@angular/core";
import { ModalManager } from "../../../core/services/modal-manager";

/**
 * Defines the modal host class.
 */
@Component({
    selector: "app-modal-host",
    imports: [NgComponentOutlet],
    templateUrl: "./modal-host.html"
})
export class ModalHost {
    private readonly modalManager = inject(ModalManager);
    protected readonly modals = this.modalManager.modals;
}
