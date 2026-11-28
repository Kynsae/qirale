import {
    afterRenderEffect,
    Component,
    ElementRef,
    HostListener,
    inject,
    input,
    viewChild
} from "@angular/core";
import { ContextMenuRef } from "../../../core/services/context-menu-manager";

@Component({
    selector: "app-base-context-menu",
    templateUrl: "./base-context-menu.html",
    styleUrl: "./base-context-menu.scss"
})
export class BaseContextMenu {
    private readonly menuElement = viewChild<ElementRef<HTMLElement>>("menu");
    private readonly menuRef = inject<ContextMenuRef>(ContextMenuRef);

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();

    constructor() {
        afterRenderEffect({
            earlyRead: () => {
                this.isOpen();
                this.x();
                this.y();

                const menu = this.menuElement()?.nativeElement;
                if (!menu) {
                    return null;
                }

                const { width, height } = menu.getBoundingClientRect();
                return { width, height };
            },
            write: (layout) => {
                const size = layout();
                if (size) {
                    this.menuRef.setSize(size);
                }
            }
        });
    }

    @HostListener("window:resize")
    protected onResize(): void {
        this.menuRef.dismiss();
    }

    protected dismiss(): void {
        this.menuRef.dismiss();
    }

    protected preventContextMenu(event: MouseEvent): void {
        event.preventDefault();
    }
}
