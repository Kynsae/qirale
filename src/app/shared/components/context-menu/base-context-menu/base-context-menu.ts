import {
    afterRenderEffect,
    Component,
    computed,
    DOCUMENT,
    ElementRef,
    HostListener,
    inject,
    input,
    signal,
    viewChild
} from "@angular/core";
import { ContextMenuRef } from "../../../../core/services/context-menu-manager";
import { clamp } from "../../../../core/utils/math";

@Component({
    selector: "app-base-context-menu",
    templateUrl: "./base-context-menu.html",
    styleUrl: "./base-context-menu.scss"
})
export class BaseContextMenu {
    private readonly menuElement = viewChild<ElementRef<HTMLElement>>("menu");
    private readonly menuRef = inject<ContextMenuRef>(ContextMenuRef);
    private readonly menuSize = signal({ width: 0, height: 0 });
    private readonly marginPx = 13;

    private readonly viewport = inject(DOCUMENT).defaultView;

    public readonly isOpen = input.required<boolean>();
    public readonly x = input.required<number>();
    public readonly y = input.required<number>();
    public readonly align = input.required<"left" | "right">();

    protected readonly position = computed(() => {
        const maxX = (this.viewport?.innerWidth ?? 0) - this.menuSize().width - this.marginPx;
        const maxY = (this.viewport?.innerHeight ?? 0) - this.menuSize().height - this.marginPx;
        const offset = this.align() === "right" ? this.menuSize().width : 0;

        return {
            x: clamp(this.x() - offset, this.marginPx, maxX),
            y: clamp(this.y(), this.marginPx, maxY)
        };
    });

    constructor() {
        afterRenderEffect({
            earlyRead: () => {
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
                    this.menuSize.set(size);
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
