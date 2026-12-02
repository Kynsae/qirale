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

/**
 * Defines the virtual range type.
 */
type VirtualRange<T> = {
    bottomOffset: number;
    items: readonly T[];
    start: number;
    topOffset: number;
};

/**
 * Renders a fixed-height window of items using a caller-provided row template.
 */
@Component({
    imports: [NgTemplateOutlet],
    selector: "app-virtual-scroll",
    styleUrl: "./virtual-scroll.scss",
    templateUrl: "./virtual-scroll.html"
})
export class VirtualScroll<T> implements AfterViewInit, OnDestroy {
    /**
     * INPUTS
     */
    public readonly items = input.required<readonly T[]>();
    public readonly trackBy = input<(item: T) => unknown>((item) => item);
    public readonly scrollContainer = input<HTMLElement | undefined>(undefined);

    // Number of extra rows to render before and after the visible range.
    public readonly overscan = input(2);

    /**
     * VIEW QUERIES
     */
    private readonly itemTemplate = contentChild.required<TemplateRef<unknown>>(TemplateRef);
    private readonly viewport = viewChild.required<ElementRef<HTMLDivElement>>("viewport");
    private readonly content = viewChild.required<ElementRef<HTMLDivElement>>("content");
    private readonly firstRow = viewChild<ElementRef<HTMLElement>>("virtualRow");

    /**
     * SIGNALS
     */
    private readonly firstVisibleRow = signal(0);
    private readonly viewportHeight = signal(0);
    private readonly measuredItemSize = signal(0);

    /**
     * OBSERVERS AND CLEANUP
     */
    private resizeObserver?: ResizeObserver;
    private disclosureObserver?: MutationObserver;
    private scrollElement?: HTMLElement;

    /**
     * Handles scroll.
     */
    private readonly handleScroll = (): void => this.updateScrollMetrics();
    /**
     * Handles layout transition.
     */
    private readonly handleLayoutTransition = (): void => this.updateScrollMetrics();

    /**
     * COMPUTED SIGNALS
     */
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

    /**
     * Initializes behavior that depends on the component view.
     */
    public ngAfterViewInit(): void {
        const viewport = this.viewport().nativeElement;
        const content = this.content().nativeElement;
        this.scrollElement = this.scrollContainer() ?? viewport;
        this.scrollElement.addEventListener("scroll", this.handleScroll, { passive: true });

        if (this.scrollContainer()) {
            this.scrollElement.addEventListener("transitionend", this.handleLayoutTransition);
            if (typeof MutationObserver !== "undefined") {
                this.disclosureObserver = new MutationObserver(this.handleScroll);
                this.disclosureObserver.observe(this.scrollElement, {
                    attributes: true,
                    attributeFilter: ["open"],
                    subtree: true
                });
            }
        }

        /**
         * Updates row dimensions and the current visible range.
         */
        const updateLayoutMetrics = (): void => {
            const row = this.firstRow()?.nativeElement;
            if (row) {
                const bounds = row.getBoundingClientRect();
                const itemSize = bounds.bottom - bounds.top;
                if (Number.isFinite(itemSize) && itemSize > 0) {
                    this.measuredItemSize.set(itemSize);
                    this.resizeObserver?.observe(row);
                }
            }

            this.updateScrollMetrics();
        };

        updateLayoutMetrics();
        if (typeof ResizeObserver !== "undefined") {
            this.resizeObserver = new ResizeObserver(updateLayoutMetrics);
            this.resizeObserver.observe(this.scrollElement);
            this.resizeObserver.observe(content);
            const row = this.firstRow()?.nativeElement;
            if (row) this.resizeObserver.observe(row);
        }
    }

    /**
     * Releases resources when the component is destroyed.
     */
    public ngOnDestroy(): void {
        this.scrollElement?.removeEventListener("scroll", this.handleScroll);
        this.scrollElement?.removeEventListener("transitionend", this.handleLayoutTransition);
        this.disclosureObserver?.disconnect();
        this.resizeObserver?.disconnect();
    }

    /**
     * Updates scroll metrics.
     */
    private updateScrollMetrics(): void {
        const scrollElement = this.scrollElement;
        if (!scrollElement) return;

        const itemSize = this.measuredItemSize();
        if (!this.scrollContainer()) {
            this.viewportHeight.set(scrollElement.clientHeight);
            if (itemSize > 0) {
                this.firstVisibleRow.set(Math.floor(scrollElement.scrollTop / itemSize));
            }
            return;
        }

        const viewport = this.viewport().nativeElement;
        const listTop =
            viewport.getBoundingClientRect().top -
            scrollElement.getBoundingClientRect().top +
            scrollElement.scrollTop;
        const scrollTop = Math.max(0, scrollElement.scrollTop - listTop);
        const visibleHeight = Math.max(
            0,
            scrollElement.clientHeight - Math.max(0, listTop - scrollElement.scrollTop)
        );

        this.viewportHeight.set(visibleHeight);
        if (itemSize > 0) {
            this.firstVisibleRow.set(Math.floor(scrollTop / itemSize));
        }
    }

    /**
     * Tracks item.
     */
    protected trackItem(item: T): unknown {
        return this.trackBy()(item);
    }
}
