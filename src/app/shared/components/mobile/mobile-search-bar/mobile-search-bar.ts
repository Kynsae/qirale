import { Component, computed, inject } from "@angular/core";
import { SVGViewer } from "../../icon/svg-viewer";
import { ModalManager } from "../../../../core/services/modal-manager";

@Component({
    imports: [SVGViewer],
    selector: "app-mobile-search-bar",
    styleUrl: "./mobile-search-bar.scss",
    templateUrl: "./mobile-search-bar.html"
})
export class MobileSearchBar {
    private readonly modalManager = inject(ModalManager);
    
    public readonly hide = computed<boolean>(() => {
        return this.modalManager.modals().length > 0;
    });

    public tempTest(): void {

    }
}
