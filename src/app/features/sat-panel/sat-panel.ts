import {
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    input,
    linkedSignal,
    viewChild
} from "@angular/core";
import { SVGViewer } from "../../shared/components/icon/svg-viewer";
import { Satellite } from "../../core/models/satellite/satellite.model";
import { AppIconName } from "../../core/constants/app-icons.data";
import { TimeSlider } from "../../shared/components/time-slider/time-slider";
import { SatInlineProperty } from "../../shared/components/sat-inline-property/sat-inline-property";
import { SatViewManager } from "../sat-model-view/sat-view-manager";
import { TooltipAlignment, TooltipManager } from "../../core/services/tooltip-manager";
import { Button } from "../../shared/components/button/button";
import { UserLocationManager } from "../../core/services/user-location-manager";
import { SatellitePassManager } from "../../core/services/satellite-pass-manager";
import { SatellitePositionStore } from "../map-view/state/satellite-position.store";
import { MapApi } from "../map-view/state/map-api";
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
 * Describes the action contract.
 */
interface Action {
    id: string;
    icon: AppIconName;
    description: string;
    trigger: () => void;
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
export class SatPanel {
    private readonly panel = viewChild.required<ElementRef<HTMLDivElement>>("panel");

    /**
     * SERVICES
     */
    private readonly satViewManager = inject(SatViewManager);
    private readonly tooltipManager = inject(TooltipManager);
    private readonly satellitePassManager = inject(SatellitePassManager);
    private readonly satellitePositions = inject(SatellitePositionStore);
    private readonly mapApi = inject(MapApi);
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
    protected readonly isTracking = this.satellitePositions.isTracking;

    /**
     * Creates a new sat panel instance.
     */
    constructor() {
        effect(() => {
            if (this.isOpen()) {
                this.panel().nativeElement.scrollTop = 0;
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
                        name: "orbital_regime",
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
                        description: "Lowest altitude in the orbit.",
                        value: satellite?.periapsis,
                        unit: "KM"
                    },
                    {
                        name: "apoapsis",
                        description: "Highest altitude in the orbit.",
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
                        description: "How much the orbit differs from a circle.",
                        value: satellite?.eccentricity
                    }
                ]
            },
            {
                name: "identification",
                icon: "book",
                items: [
                    {
                        name: "cospar_id",
                        description: "International identifier assigned to the space object.",
                        value: satellite?.id
                    },
                    {
                        name: "norad_id",
                        description: "Catalog number assigned by NORAD.",
                        value: satellite?.noradId
                    },
                    {
                        name: "launch_date",
                        description: "Date the satellite was launched.",
                        value: this.formatDate(satellite?.launchDate)
                    },
                    {
                        name: "launch_site",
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
                        name: "mean_anomaly",
                        description: "Orbital angle used to locate the satellite at its epoch.",
                        value: satellite?.meanAnomaly
                    },
                    {
                        name: "mean_motion",
                        description: "Number of orbits completed per day.",
                        value: satellite?.meanMotion
                    },
                    {
                        name: "revolution",
                        description: "Orbit count at the element set's reference time.",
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

    protected readonly ACTIONS: Action[] = [
        {
            id: "expand",
            icon: "expand",
            description: "Show the satellite 3D model.",
            trigger: () => this.openSatView()
        },
        {
            id: "track",
            icon: "focus",
            description: "Follow the satellite along its orbit.",
            trigger: () => this.trackSat()
        }
    ];

    /**
     * Requests location.
     */
    protected requestLocation(): void {
        void this.userLocationManager.getPosition();
    }

    /**
     * Tracks sat.
     */
    protected trackSat(): void {
        const satellite = this._satellite();
        if (!satellite) throw new Error("Cannot follow a satellite when none is selected.");
        this.mapApi.followSatellite(satellite.id);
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
    protected openSatView(): void {
        this.satViewManager.isOpen.set(true);
    }

    /**
     * Closes the active menu.
     */
    protected close(): void {
        this.isOpen.set(false);
    }
}
