import {
    AfterViewInit,
    Component,
    ElementRef,
    OnDestroy,
    TemplateRef,
    computed,
    contentChild,
    input,
    signal,
    viewChild
} from "@angular/core";
import { NgTemplateOutlet } from "@angular/common";

type VirtualRange<T> = {
    bottomOffset: number;
    items: readonly T[];
    start: number;
    topOffset: number;
};

/** Renders a fixed-height window of items using a caller-provided row template. */
@Component({
    imports: [NgTemplateOutlet],
    selector: "app-virtual-scroll",
    styleUrl: "./virtual-scroll.scss",
    templateUrl: "./virtual-scroll.html"
})
export class VirtualScroll<T> implements AfterViewInit, OnDestroy {
    /** INPUTS */
    readonly items = input.required<readonly T[]>();
    readonly trackBy = input<(item: T) => unknown>((item) => item);

    // Number of extra rows to render before and after the visible range.
    readonly overscan = input(2);

    /** VIEW QUERIES */
    private readonly itemTemplate = contentChild.required<TemplateRef<unknown>>(TemplateRef);
    private readonly viewport = viewChild.required<ElementRef<HTMLDivElement>>("viewport");
    private readonly content = viewChild.required<ElementRef<HTMLDivElement>>("content");
    private readonly firstRow = viewChild<ElementRef<HTMLElement>>("virtualRow");

    /** SIGNALS */
    private readonly firstVisibleRow = signal(0);
    private readonly viewportHeight = signal(0);
    private readonly measuredItemSize = signal(0);

    /** OBSERVERS AND CLEANUP */
    private resizeObserver?: ResizeObserver;

    /** COMPUTED SIGNALS */
    protected readonly virtualRange = computed<VirtualRange<T>>(() => {
        const items = this.items();
        const itemSize = this.measuredItemSize();

        if (itemSize <= 0) {
            return {
                bottomOffset: 0,
                items: items.slice(0, 1),
                start: 0,
                topOffset: 0
            };
        }

        const visibleRows = Math.max(1, Math.ceil(this.viewportHeight() / itemSize) + 1);
        const overscan = Math.max(0, Math.floor(this.overscan()));
        const firstVisible = Math.min(this.firstVisibleRow(), Math.max(0, items.length - 1));
        const start = Math.max(0, firstVisible - overscan);
        const end = Math.min(items.length, firstVisible + visibleRows + overscan);

        return {
            bottomOffset: (items.length - end) * itemSize,
            items: items.slice(start, end),
            start,
            topOffset: start * itemSize
        };
    });

    public ngAfterViewInit(): void {
        const viewport = this.viewport().nativeElement;
        const content = this.content().nativeElement;

        const updateLayoutMetrics = (): void => {
            this.viewportHeight.set(viewport.clientHeight);

            const row = this.firstRow()?.nativeElement;
            if (!row) return;

            const bounds = row.getBoundingClientRect();
            const itemSize = bounds.bottom - bounds.top;
            if (Number.isFinite(itemSize) && itemSize > 0) {
                this.measuredItemSize.set(itemSize);
                this.resizeObserver?.observe(row);
            }
        };

        updateLayoutMetrics();
        if (typeof ResizeObserver !== "undefined") {
            this.resizeObserver = new ResizeObserver(updateLayoutMetrics);
            this.resizeObserver.observe(viewport);
            this.resizeObserver.observe(content);
            const row = this.firstRow()?.nativeElement;
            if (row) this.resizeObserver.observe(row);
        }
    }

    public ngOnDestroy(): void {
        this.resizeObserver?.disconnect();
    }

    protected trackItem(item: T): unknown {
        return this.trackBy()(item);
    }

    protected onScroll(event: Event): void {
        const viewport = event.currentTarget as HTMLDivElement;
        const itemSize = this.measuredItemSize();

        if (itemSize > 0) {
            this.firstVisibleRow.set(Math.floor(Math.max(0, viewport.scrollTop) / itemSize));
        }
    }
}
