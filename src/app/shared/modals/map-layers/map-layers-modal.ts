import { Component, inject, input } from "@angular/core";
import { BaseModal } from "../base-modal/base-modal";
import { ModalRef } from "../../../core/services/modal-manager";

@Component({
    imports: [BaseModal],
    selector: "app-map-layers-modal",
    styleUrl: "./map-layers-modal.scss",
    templateUrl: "./map-layers-modal.html"
})
export class MapLayersModal {
    private readonly modalRef = inject<ModalRef<any>>(ModalRef);
    public readonly isOpen = input.required<boolean>();

    constructor() {
        console.log('im here!')
    }
}
