import { Component, ElementRef, inject, input, output, signal, viewChild } from "@angular/core";
import { SVGViewer } from "../icon/svg-viewer";
import {
    ContextMenuHorizontalAlignment,
    ContextMenuManager,
    ContextMenuVerticalAlignment
} from "../../../core/services/context-menu-manager";
import {
    DropdownMenu,
    type DropdownMenuOption,
    type DropdownMenuResult
} from "../../context-menu/dropdown-menu/dropdown-menu";

@Component({
    imports: [SVGViewer],
    selector: "app-dropdown-input",
    styleUrl: "./dropdown-input.scss",
    templateUrl: "./dropdown-input.html"
})
export class DropdownInput {
    private readonly contextMenuManager = inject(ContextMenuManager);

    public readonly value = input("SELECT PROPERTY");
    public readonly options = input<readonly DropdownMenuOption[]>([]);
    public readonly selectedKey = input<string | null | undefined>(undefined);
    public readonly selectionChange = output<string | null>();

    protected readonly popupOpen = signal(false);

    private readonly control = viewChild.required<ElementRef<HTMLElement>>("control");
    private popupRequest = 0;

    protected async togglePopup(event: MouseEvent): Promise<void> {
        event.stopPropagation();

        if (this.popupOpen()) {
            const activeMenu = this.contextMenuManager.state();
            if (activeMenu?.component === DropdownMenu && activeMenu.isOpen()) {
                this.popupRequest += 1;
                this.popupOpen.set(false);
                this.contextMenuManager.close();
                return;
            }
        }

        const options = this.options();
        if (options.length === 0) {
            return;
        }

        const trigger = this.control().nativeElement.getBoundingClientRect();
        const below = window.innerHeight - trigger.bottom - 35;
        const above = trigger.top - 35;
        const opensBelow = below >= 180 || below >= above;
        const maxHeight = Math.max(40, Math.min(280, opensBelow ? below : above));

        const request = ++this.popupRequest;
        this.popupOpen.set(true);
        try {
            const result = await this.contextMenuManager.show<DropdownMenuResult, DropdownMenu>(
                DropdownMenu,
                trigger.right - 8,
                opensBelow ? trigger.bottom + 4 : trigger.top - 4,
                {
                    vertical: opensBelow
                        ? ContextMenuVerticalAlignment.BOTTOM
                        : ContextMenuVerticalAlignment.TOP,
                    horizontal: ContextMenuHorizontalAlignment.RIGHT
                },
                {
                    inputs: {
                        options,
                        selectedKey: this.selectedKey(),
                        maxHeight
                    },
                    verticalGapPx: 0
                }
            );

            if (result) {
                this.selectionChange.emit(result.selectedKey);
            }
        } finally {
            if (request === this.popupRequest) {
                this.popupOpen.set(false);
            }
        }
    }
}
