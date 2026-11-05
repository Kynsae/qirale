import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { SVGViewer } from '../../shared/components/svg-viewer/svg-viewer';
import { Checkbox } from '../../shared/components/checkbox/checkbox';
import { SatellitesManager } from '../../core/services/satellites-manager';
import { ScrollManager } from '../../core/services/scroll-manager';
import { ORBITAL_REGIMES } from '../../core/constants/orbital-regimes.data';
import { SATELLITE_NETWORKS } from '../../core/constants/satellite-networks.data';

type FilterPreference = {
  label: string;
  checked: boolean;
};

type FilterGroupPreference = FilterPreference & {
  childs: FilterPreference[];
};

@Component({
  imports: [
    SVGViewer,
    Checkbox
  ],
  selector: 'app-search-panel',
  styleUrl: './search-panel.scss',
  templateUrl: './search-panel.html',
})
export class SearchPanel implements AfterViewInit, OnDestroy {
  /** SERVICES */
  protected readonly satellitesManager = inject(SatellitesManager);
  private readonly scrollManager = inject(ScrollManager);

  /** ELEMENT_REFS */
  private readonly satellitesViewport = viewChild.required<ElementRef<HTMLDivElement>>('satellitesViewport');
  private readonly satellitesContent = viewChild.required<ElementRef<HTMLDivElement>>('satellitesContent');
  
  /** CONSTANTS */
  protected readonly FILTERS: FilterGroupPreference[] = [
    {
      label: "network",
      checked: false,
      childs: Object.values(SATELLITE_NETWORKS).map((network) => ({
        label: network,
        checked: false,
      }))
    },
    {
      label: "object type",
      checked: false,
      childs: [
        {
          label: "payload",
          checked: false
        },
        {
          label: "debris",
          checked: false
        },
        {
          label: "unknown",
          checked: false
        },
      ]
    },
    {
      label: "orbital regimes",
      checked: false,
      childs: Object.values(ORBITAL_REGIMES).map((regime) => ({
        label: regime,
        checked: false,
      })),
    },
    {
      label: "launch date",
      checked: false,
      childs: []
    }
  ];

  /** SIGNALS */
  private readonly firstVisibleRow = signal<number>(0);
  private readonly viewportHeight = signal<number>(0);
  private readonly rowPitch = signal<number>(0);

  /** VARIABLES */
  private resizeObserver?: ResizeObserver;
  private destroyNestedScroller?: () => void;

  /** COMPUTED */

  /** Number of selected filters, including checked groups that have no child options. */
  protected get activeFilterCount(): number {
    return this.FILTERS.reduce(
      (count, filter) => count + (filter.childs.length > 0
        ? filter.childs.filter((child) => child.checked).length
        : Number(filter.checked)),
      0,
    );
  }
  
  // Returns the visible satellite slice and spacer sizes for the virtual list.
  protected readonly virtualRange = computed(() => {
    const satellites = this.satellitesManager.satellites();
    const rowPitch = this.rowPitch();

    if (rowPitch <= 0) {
      return {
        bottomOffset: 0,
        items: satellites.slice(0, 1),
        start: 0,
        topOffset: 0,
      };
    }

    const viewportHeight = this.viewportHeight();
    const firstVisible = this.firstVisibleRow();
    
    // Include a partial row at either edge, then overscan by one viewport.
    const viewportRows = Math.max(1, Math.ceil(viewportHeight / rowPitch) + 1);
    const start = Math.max(0, firstVisible - viewportRows);
    const end = Math.min(
      satellites.length,
      firstVisible + viewportRows * 2,
    );

    return {
      bottomOffset: (satellites.length - end) * rowPitch,
      items: satellites.slice(start, end),
      start,
      topOffset: start * rowPitch,
    };
  });


  /** Observes viewport size changes used by virtualization. */
  public ngAfterViewInit(): void {
    const viewport = this.satellitesViewport().nativeElement;
    const content = this.satellitesContent().nativeElement;
    this.destroyNestedScroller = this.scrollManager.attachNestedScroller(viewport, content);

    /** Refreshes the viewport height and the row pitch defined by the list's CSS. */
    const updateLayoutMetrics = (): void => {
      this.viewportHeight.set(viewport.clientHeight);
      const pitch = Number.parseFloat(
        getComputedStyle(viewport).getPropertyValue('--satellites-row-pitch'),
      );
      if (Number.isFinite(pitch) && pitch > 0) {
        this.rowPitch.set(pitch);
      }
    };

    updateLayoutMetrics();
    this.resizeObserver = new ResizeObserver(updateLayoutMetrics);
    this.resizeObserver.observe(viewport);
  }

  /** Disconnects the viewport observer when the panel is destroyed. */
  public ngOnDestroy(): void {
    this.destroyNestedScroller?.();
    this.resizeObserver?.disconnect();
  }

  /** 
   * Updates the first visible row after the results viewport scrolls.
   * @param event Scroll event emitted by the results viewport.
   */
  protected onSatellitesScroll(event: Event): void {
    const viewport = event.currentTarget as HTMLDivElement;
    const rowPitch = this.rowPitch();

    if (rowPitch > 0) {
      this.firstVisibleRow.set(Math.floor(Math.max(0, viewport.scrollTop) / rowPitch));
    }
  }

  /** 
   * Maps a catalog object type code to the label shown in a result card.
   * @param objectType Numeric object type from the satellite catalog.
   * @returns The display label for the object type.
   */
  protected objectTypeLabel(objectType: number): string {
    switch (objectType) {
      case 0: return 'PAYLOAD';
      case 1: return 'ROCKET BODY';
      case 2: return 'DEBRIS';
      case 3: return 'UNKNOWN';
      case 4: return 'OTHER';
      default: return 'UNKNOWN';
    }
  }

  /** 
   * Sets a filter group's checked state and applies it to every child filter.
   * @param group Filter group to update.
   * @param checked Whether the group and its children should be checked.
   */
  protected onGroupCheckedChange(group: FilterGroupPreference, checked: boolean): void {
    group.checked = checked;
    group.childs.forEach((child) => child.checked = checked);
  }

  /** 
   * Updates one child filter and recalculates the parent group's checked state.
   * @param group Parent filter group.
   * @param child Child filter to update.
   * @param checked Whether the child filter should be checked.
   */
  protected onChildCheckedChange(
    group: FilterGroupPreference,
    child: FilterPreference,
    checked: boolean,
  ): void {
    child.checked = checked;
    group.checked = this.isGroupChecked(group);
  }

  /**
   * Checks whether every child filter in a group is checked.
   * @param group Filter group to inspect.
   * @returns Whether the group is fully checked; empty groups use their own checked state.
   */
  protected isGroupChecked(group: FilterGroupPreference): boolean {
    if (group.childs.length === 0) return group.checked;
    return group.childs.every((child) => child.checked);
  }

  /** 
   * Checks whether some, but not all, child filters in a group are checked.
   * @param group Filter group to inspect.
   * @returns Whether the group should appear partially checked.
   */
  protected isGroupPartial(group: FilterGroupPreference): boolean {
    const checkedCount = group.childs.filter((child) => child.checked).length;
    return checkedCount > 0 && checkedCount < group.childs.length;
  }
}
