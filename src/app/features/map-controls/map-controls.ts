import { Component, computed, DestroyRef, DOCUMENT, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { fromEvent } from "rxjs";
import { SVGViewer } from "../../shared/ui/icon/svg-viewer";
import { UserLocationService } from "../../shared/services/user-location.service";
import { MapViewCommandStore } from "../map-view/state/map-view-command.store";
import { ContextMenuManager } from "../../shared/services/context-menu-manager";
import { ContextMenuAction } from "../../shared/models/context-menu-action.model";
import { ContextMenuSection } from "../../shared/models/context-menu-section.model";

type MapControlView = "polar" | "globe" | "map";

@Component({
    imports: [SVGViewer],
    selector: "app-map-controls",
    styleUrl: "./map-controls.scss",
    templateUrl: "./map-controls.html"
})
export class MapControls {
    /** SERVICES */
    private readonly destroyRef = inject(DestroyRef);
    private readonly doc = inject(DOCUMENT);
    private readonly locationService = inject(UserLocationService);
    private readonly mapViewCommands = inject(MapViewCommandStore);
    private readonly contextMenuManager = inject(ContextMenuManager);

    /** SIGNALS */
    protected readonly currentView = computed<MapControlView>(() =>
        this.mapViewCommands.mode() === "globe" ? "globe" : "map"
    );
    private readonly testOrbitVisibility = signal(false);

    constructor() {
        fromEvent<KeyboardEvent>(this.doc, "keydown", { capture: true })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((event) => this.onGlobalKeydown(event));
    }

    protected async onLocationClick(): Promise<void> {
        const location = await this.locationService.getPosition();
        if (location) this.mapViewCommands.requestCenterOnLocation(location);
    }

    protected onZoomIn(): void {
        this.mapViewCommands.requestZoomIn();
    }

    protected onZoomOut(): void {
        this.mapViewCommands.requestZoomOut();
    }

    protected changeView(name: MapControlView): void {
        if (name === "polar") return;

        this.mapViewCommands.requestMode(name === "map" ? "mercator" : "globe");
    }

    private readonly MAP_LAYERS_MENU: ContextMenuSection[] = [
        {
            id: "satellites",
            name: "SATELLITES",
            actions: [
                {
                    id: "orbits",
                    label: "ORBITS",
                    icon: "orbit",
                    type: "toggle",
                    shortcut: ["O"],
                    active: this.testOrbitVisibility,
                    toggle: () => this.testOrbitVisibility.update((active) => !active)
                },
                {
                    id: "coverage",
                    label: "COVERAGE",
                    icon: "cone",
                    type: "toggle",
                    shortcut: ["C"],
                    active: this.mapViewCommands.coverageEnabled,
                    toggle: () =>
                        this.mapViewCommands.setCoverageEnabled(
                            !this.mapViewCommands.coverageEnabled()
                        )
                }
            ]
        },
        {
            id: "map",
            name: "MAP",
            actions: [
                {
                    id: "grid",
                    label: "GRID",
                    icon: "grid",
                    type: "toggle",
                    shortcut: ["G"],
                    active: this.mapViewCommands.gridEnabled,
                    toggle: () =>
                        this.mapViewCommands.setGridEnabled(!this.mapViewCommands.gridEnabled())
                },
                {
                    id: "sunlight",
                    label: "SUNLIGHT",
                    icon: "sun",
                    type: "toggle",
                    shortcut: ["S"],
                    active: this.mapViewCommands.dayNightEnabled,
                    toggle: () =>
                        this.mapViewCommands.setDayNightEnabled(
                            !this.mapViewCommands.dayNightEnabled()
                        )
                },
                {
                    id: "labels",
                    label: "LABELS",
                    icon: "text",
                    type: "toggle",
                    shortcut: ["L"],
                    active: this.mapViewCommands.labelsEnabled,
                    toggle: () =>
                        this.mapViewCommands.setLabelsEnabled(!this.mapViewCommands.labelsEnabled())
                }
            ]
        }
    ];

    private onGlobalKeydown(event: KeyboardEvent): void {
        if (event.repeat || event.isComposing || this.isEditingText(event.target)) return;

        for (const section of this.MAP_LAYERS_MENU) {
            for (const action of section.actions) {
                if (!action.shortcut || !this.matchesShortcut(event, action.shortcut)) continue;

                event.preventDefault();
                this.activateAction(action);
                return;
            }
        }
    }

    private activateAction(action: ContextMenuAction): void {
        if (action.type === "toggle") {
            action.toggle();
            return;
        }

        action.action();
    }

    private matchesShortcut(event: KeyboardEvent, shortcut: string[]): boolean {
        const keys = shortcut.map((key) => key.trim().toLowerCase()).filter(Boolean);
        const modifierKeys = new Set([
            "ctrl",
            "control",
            "shift",
            "alt",
            "option",
            "meta",
            "cmd",
            "command"
        ]);
        const mainKeys = keys.filter((key) => !modifierKeys.has(key));

        if (mainKeys.length !== 1) return false;

        const hasModifier = (...names: string[]): boolean =>
            names.some((name) => keys.includes(name));
        const hasCtrl = hasModifier("ctrl", "control");
        const hasAlt = hasModifier("alt", "option");
        const hasMeta = hasModifier("meta", "cmd", "command");
        const hasShift = hasModifier("shift");

        return (
            event.key.toLowerCase() === mainKeys[0] &&
            event.ctrlKey === hasCtrl &&
            event.altKey === hasAlt &&
            event.metaKey === hasMeta &&
            (!hasShift || event.shiftKey)
        );
    }

    private isEditingText(target: EventTarget | null): boolean {
        if (!(target instanceof Element)) return false;

        return Boolean(
            target.closest(
                "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']"
            )
        );
    }

    protected readonly mapLayersMenuOpen = computed(
        () => this.contextMenuManager.state()?.sections === this.MAP_LAYERS_MENU
    );

    protected toggleMapLayers(event: MouseEvent): void {
        event.preventDefault();

        if (this.mapLayersMenuOpen()) {
            this.contextMenuManager.close();
            return;
        }

        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.contextMenuManager.open({
            x: rect.right,
            y: rect.bottom + 20,
            align: "right",
            sections: this.MAP_LAYERS_MENU
        });
    }
}
