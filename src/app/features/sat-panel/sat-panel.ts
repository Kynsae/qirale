import {
    afterRenderEffect,
    AfterViewInit,
    Component,
    computed,
    ElementRef,
    inject,
    input,
    linkedSignal,
    OnDestroy,
    signal,
    viewChild
} from "@angular/core";
import { SVGViewer } from "../../shared/components/icon/svg-viewer";
import { Satellite } from "../../core/models/satellite/satellite.model";
import { AppIconName } from "../../core/constants/app-icons.data";
import { TimeSlider } from "../../shared/components/time-slider/time-slider";
import { SatInlineProperty } from "../../shared/components/sat-inline-property/sat-inline-property";
import { SatelliteModelViewManager } from "../sat-model-view/satellite-model-view-manager";
import { resolveSatelliteModelSource } from "../sat-model-view/satellite-model/satellite-model.asset";
import { publicAssetUrl } from "../../core/utils/public-asset-url";
import { TooltipAlignment, TooltipManager } from "../../core/services/tooltip-manager";
import { Button } from "../../shared/components/button/button";
import { UserLocationManager } from "../../core/services/user-location-manager";
import { SatellitePassManager } from "../../core/services/satellite-pass-manager";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";

/**
 * Describes the menu contract.
 */
interface Menu {
    name: string;
    icon: AppIconName;
    items: MenuItem[];
}

/**
 * Describes the menu item contract.
 */
export interface MenuItem {
    name: string;
    description: string;
    value: number | string | null | undefined;
    unit?: string;
}

/**
 * Defines the sat panel class.
 */
@Component({
    imports: [SVGViewer, TimeSlider, SatInlineProperty, Button],
    selector: "app-sat-panel",
    styleUrl: "./sat-panel.scss",
    templateUrl: "./sat-panel.html"
})
export class SatPanel implements AfterViewInit, OnDestroy {
    private readonly panel = viewChild.required<ElementRef<HTMLDivElement>>("panel");
    private readonly satelliteName =
        viewChild.required<ElementRef<HTMLParagraphElement>>("satelliteName");
    private titleVisibilityObserver: IntersectionObserver | null = null;

    /**
     * SERVICES
     */
    private readonly satelliteModelViewManager = inject(SatelliteModelViewManager);
    private readonly tooltipManager = inject(TooltipManager);
    private readonly satellitePassManager = inject(SatellitePassManager);
    private readonly simulationClockManager = inject(SimulationClockManager);
    protected readonly userLocationManager = inject(UserLocationManager);

    /**
     * INPUTS
     */
    public readonly satellite = input<Satellite | null>(null);

    /**
     * SIGNALS
     */
    protected readonly _satellite = linkedSignal<Satellite | null | undefined, Satellite | null>({
        source: this.satellite,
        computation: (satellite, previous) => {
            return satellite ?? previous?.value ?? null;
        }
    });

    protected readonly isOpen = linkedSignal<Satellite | null, boolean>({
        source: this.satellite,
        computation: (satellite) => satellite !== null
    });

    protected readonly satelliteTitleVisible = signal(true);

    private readonly modelPreviewSource = computed(() => {
        const satellite = this._satellite();
        const modelSource = resolveSatelliteModelSource(satellite);
        if (!modelSource) return null;

        const modelName = modelSource
            .slice(modelSource.lastIndexOf("/") + 1)
            .replace(/\.glb$/i, "");
        return publicAssetUrl(`data/satellites/previews/${modelName}.webp`);
    });

    protected readonly previewImageSource = linkedSignal(() => this.modelPreviewSource());
    protected readonly hasPreviewModel = computed(() => this.modelPreviewSource() !== null);

    protected onPreviewImageError(): void {
        const fallbackSource = publicAssetUrl("images/satellite-model-preview.png");
        if (this.previewImageSource() !== fallbackSource) {
            this.previewImageSource.set(fallbackSource);
        }
    }

    public ngAfterViewInit(): void {
        this.titleVisibilityObserver = new IntersectionObserver(
            ([entry]) => this.satelliteTitleVisible.set(entry.isIntersecting),
            { root: this.panel().nativeElement }
        );
        this.titleVisibilityObserver.observe(this.satelliteName().nativeElement);
    }

    public ngOnDestroy(): void {
        this.titleVisibilityObserver?.disconnect();
    }

    /**
     * Creates a new sat panel instance.
     */
    public constructor() {
        afterRenderEffect({
            write: () => {
                const satellite = this.satellite();
                if (satellite !== null && this.isOpen()) {
                    this.panel().nativeElement.scrollTop = 0;
                }
            }
        });
    }

    protected readonly nextPass = computed(() =>
        this.satellitePassManager.calculateNextPass(
            this._satellite(),
            this.simulationClockManager.currentTime()
        )
    );

    protected readonly MENUS = computed<Menu[]>(() => {
        const satellite = this._satellite();
        const nextPass = this.nextPass();
        const now = this.simulationClockManager.currentTime();
        const currentMetrics = this.satellitePassManager.calculateCurrentMetrics(satellite, now);
        const visibleInMs = nextPass ? nextPass.aos - now : null;
        const durationMs = nextPass ? nextPass.los - nextPass.aos : null;

        return [
            {
                name: "next pass",
                icon: "tracker",
                items: [
                    {
                        name: "visible in",
                        description: "Time remaining until the satellite is visible.",
                        value:
                            visibleInMs === null
                                ? "—"
                                : visibleInMs > 0
                                  ? this.formatDuration(visibleInMs)
                                  : nextPass && now <= nextPass.los
                                    ? "NOW"
                                    : "—",
                        unit: "UTC"
                    },
                    {
                        name: "duration",
                        description: "How long the satellite will remain visible during the pass.",
                        value:
                            durationMs !== null && nextPass && nextPass.los > now
                                ? this.formatDuration(durationMs)
                                : "—",
                        unit: "UTC"
                    },
                    {
                        name: "azimuth",
                        description: "Direction to the satellite along the horizon.",
                        value: currentMetrics?.azimuthDegrees?.toFixed(1) ?? "—",
                        unit: "DEG"
                    },
                    {
                        name: "elevation",
                        description: "Angle of the satellite above the horizon.",
                        value: currentMetrics?.elevationDegrees?.toFixed(1) ?? "—",
                        unit: "DEG"
                    },
                    {
                        name: "brightness",
                        description:
                            "Relative estimate; 100% represents full phase at 500 km range.",
                        value: String(currentMetrics?.brightnessPercent ?? 0).padStart(3, "0"),
                        unit: "%"
                    }
                ]
            },
            {
                name: "location",
                icon: "rotation",
                items: [
                    {
                        name: "latitude",
                        description: "Satellite's current north-south position.",
                        value: currentMetrics?.latitude.toFixed(5) ?? "—",
                        unit: "DEG"
                    },
                    {
                        name: "longitude",
                        description: "Satellite's current east-west position.",
                        value: currentMetrics?.longitude.toFixed(5) ?? "—",
                        unit: "DEG"
                    },
                    {
                        name: "speed",
                        description: "Satellite's orbital speed.",
                        value: currentMetrics
                            ? Math.round(currentMetrics.speedKmh).toString()
                            : "—",
                        unit: "KM/h"
                    },
                    {
                        name: "altitude",
                        description: "Satellite's height above Earth's surface.",
                        value: currentMetrics ? currentMetrics.altitudeKm.toFixed(1) : "—",
                        unit: "KM"
                    }
                ]
            },
            {
                name: "radio",
                icon: "radio_waves",
                items: [
                    {
                        name: "callsign",
                        description: "Radio identifier used to contact the satellite.",
                        value: "PLQ9"
                    },
                    {
                        name: "uplink",
                        description: "Frequency used to transmit signals to the satellite.",
                        value: "145.900",
                        unit: "MHz"
                    },
                    {
                        name: "downlink",
                        description: "Frequency used by the satellite to transmit signals back.",
                        value: "432.300",
                        unit: "MHz"
                    },
                    {
                        name: "mode",
                        description: "Radio transmission mode.",
                        value: "FM"
                    }
                ]
            },
            {
                name: "orbit",
                icon: "orbit",
                items: [
                    {
                        name: "orbital regime",
                        description: "Category of orbit based on its altitude and shape.",
                        value: satellite?.orbitalRegime
                    },
                    {
                        name: "period",
                        description: "Time taken to complete one orbit.",
                        value: satellite?.period,
                        unit: "MIN"
                    },
                    {
                        name: "periapsis",
                        description: "Nearest point in the orbit from the central body.",
                        value: satellite?.periapsis,
                        unit: "KM"
                    },
                    {
                        name: "apoapsis",
                        description: "Farthest point in the orbit from the central body.",
                        value: satellite?.apoapsis,
                        unit: "KM"
                    },
                    {
                        name: "inclination",
                        description: "Angle of the orbit relative to Earth's equator.",
                        value: satellite?.inclination,
                        unit: "DEG"
                    },
                    {
                        name: "eccentricity",
                        description:
                            "Define the shape of the orbit (0=circular, Less than 1=elliptical)",
                        value: satellite?.eccentricity
                    }
                ]
            },
            {
                name: "identification",
                icon: "book",
                items: [
                    {
                        name: "cospar id",
                        description: "International identifier assigned to the space object.",
                        value: satellite?.id
                    },
                    {
                        name: "norad id",
                        description: "Catalog number assigned by NORAD.",
                        value: satellite?.noradId
                    },
                    {
                        name: "launch date",
                        description: "Date the satellite was launched.",
                        value: this.formatDate(satellite?.launchDate)
                    },
                    {
                        name: "launch site",
                        description: "Location from which the satellite was launched.",
                        value: satellite?.launchSite
                    }
                ]
            },
            {
                name: "advanced",
                icon: "cube",
                items: [
                    {
                        name: "epoch",
                        description: "Time elapsed since the satellite's orbital parameters epoch.",
                        value: this.formatEpochAge(satellite?.epoch, now)
                    },
                    {
                        name: "mean anomaly",
                        description: "Orbital angle used to locate the satellite at its epoch.",
                        value: satellite?.meanAnomaly
                    },
                    {
                        name: "mean motion",
                        description: "Number of orbits completed per day.",
                        value: satellite?.meanMotion
                    },
                    {
                        name: "revolution",
                        description: "The number of orbits the object has completed at Epoch Time.",
                        value: satellite?.revAtEpoch
                    },
                    {
                        name: "bstar",
                        description: "SGP4 parameter used to model atmospheric resistance.",
                        value: satellite?.bstar
                    }
                ]
            }
        ];
    });

    /**
     * Requests location.
     */
    protected requestLocation(): void {
        void this.userLocationManager.getPosition();
    }

    /**
     * Handles mouse enter events.
     */
    protected onMouseEnter(event: MouseEvent, description: string): void {
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.tooltipManager.show(description, rect, TooltipAlignment.BOTTOM, 15);
    }

    /**
     * Handles mouse leave events.
     */
    protected onMouseLeave(): void {
        this.tooltipManager.hide();
    }

    /**
     * Formats date.
     */
    protected formatDate(date?: string): string | null {
        if (!date) return null;

        const dateString = date.padStart(8, "0");
        const year = dateString.slice(0, 4);
        const month = Number(dateString.slice(4, 6));
        const day = dateString.slice(6, 8);
        const monthNames = [
            "JAN",
            "FEB",
            "MAR",
            "APR",
            "MAY",
            "JUN",
            "JUL",
            "AUG",
            "SEP",
            "OCT",
            "NOV",
            "DEC"
        ];

        return `${day} ${monthNames[month - 1]} ${year}`;
    }

    /**
     * Formats the elapsed time since a Unix timestamp in days, hours, and minutes.
     */
    protected formatEpochAge(
        epoch: number | null | undefined,
        currentTimeMs: number
    ): string | null {
        if (epoch === null || epoch === undefined) return null;

        const epochMs = epoch * 1000;
        if (!Number.isFinite(epochMs) || !Number.isFinite(currentTimeMs)) return null;

        const elapsedMinutes = Math.floor(Math.abs(currentTimeMs - epochMs) / 60_000);
        const days = Math.floor(elapsedMinutes / (24 * 60));
        const hours = Math.floor((elapsedMinutes % (24 * 60)) / 60);
        const minutes = elapsedMinutes % 60;
        const largestUnit =
            days > 0
                ? `${days} DAY${days === 1 ? "" : "S"}`
                : hours > 0
                  ? `${hours} HOUR${hours === 1 ? "" : "S"}`
                  : `${minutes} MINUTE${minutes === 1 ? "" : "S"}`;

        return `${currentTimeMs < epochMs ? "IN " : ""}${largestUnit}`;
    }

    /**
     * Formats duration.
     */
    protected formatDuration(durationMs: number): string {
        const totalSeconds = Math.max(0, Math.ceil(durationMs / 1000));
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
    }

    /**
     * Opens sat view.
     */
    protected openSatelliteModelView(): void {
        const satellite = this._satellite();
        if (!satellite) return;
        this.satelliteModelViewManager.openFor(satellite);
    }

    /**
     * Closes the active menu.
     */
    protected close(): void {
        this.isOpen.set(false);
    }
}
