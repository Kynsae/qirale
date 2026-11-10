import { Component, computed, input, linkedSignal } from "@angular/core";
import { SVGViewer } from "../../shared/ui/icon/svg-viewer";
import { Satellite } from "../satellite-catalog/domain/satellite.model";
import { AppIconName } from "../../shared/ui/icon/app-icons.data";
import { TimeSlider } from "../../shared/ui/time-slider/time-slider";
import { SatInlineProperty } from "../../shared/ui/sat-inline-property/sat-inline-property";

interface Menu {
    name: string;
    icon: AppIconName;
    items: MenuItem[];
}

export interface MenuItem {
    name: string;
    value: number | string | null | undefined;
    unit?: string;
}

@Component({
    imports: [SVGViewer, TimeSlider, SatInlineProperty],
    selector: "app-sat-panel",
    styleUrl: "./sat-panel.scss",
    templateUrl: "./sat-panel.html"
})
export class SatPanel {
    /** INPUTS */
    public readonly satellite = input<Satellite | null>(null);

    /** SIGNALS */
    protected readonly _satellite = linkedSignal<Satellite | null | undefined, Satellite | null>({
        source: this.satellite,
        computation: (satellite, previous) => {
            return satellite ?? previous?.value ?? null;
        }
    });

    protected readonly isOpen = computed(() => this.satellite() !== null);

    public readonly MENUS = computed<Menu[]>(() => {
        const satellite = this._satellite();

        return [
            {
                name: "next pass",
                icon: "tracker",
                items: [
                    {
                        name: "aos",
                        value: "08:21",
                        unit: "UTC"
                    },
                    {
                        name: "peak",
                        value: "08:35",
                        unit: "UTC"
                    },
                    {
                        name: "los",
                        value: "09:34",
                        unit: "UTC"
                    }
                ]
            },
            {
                name: "location",
                icon: "rotation",
                items: [
                    {
                        name: "latitude",
                        value: "41.841082",
                        unit: "DEG"
                    },
                    {
                        name: "longitude",
                        value: "32.126587",
                        unit: "DEG"
                    },
                    {
                        name: "azimut",
                        value: "43.5",
                        unit: "DEG"
                    },
                    {
                        name: "elevation",
                        value: "32.9",
                        unit: "DEG"
                    },
                    {
                        name: "speed",
                        value: "1498",
                        unit: "KM/h"
                    },
                    {
                        name: "altitude",
                        value: "459.7",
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
                        value: "PLQ9"
                    },
                    {
                        name: "uplink",
                        value: "145.900",
                        unit: "MHz"
                    },
                    {
                        name: "downlink",
                        value: "432.300",
                        unit: "MHz"
                    },
                    {
                        name: "mode",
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
                        value: satellite?.orbitalRegime
                    },
                    {
                        name: "period",
                        value: satellite?.period
                    },
                    {
                        name: "periapsis",
                        value: satellite?.periapsis,
                        unit: "KM"
                    },
                    {
                        name: "apoapsis",
                        value: satellite?.apoapsis,
                        unit: "KM"
                    },
                    {
                        name: "inclination",
                        value: satellite?.inclination,
                        unit: "DEG"
                    },
                    {
                        name: "eccentricity",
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
                        value: satellite?.id
                    },
                    {
                        name: "norad_id",
                        value: satellite?.noradId
                    },
                    {
                        name: "launch_date",
                        value: satellite?.launchDate
                    },
                    {
                        name: "launch_site",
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
                        value: satellite?.meanAnomaly
                    },
                    {
                        name: "mean_motion",
                        value: satellite?.meanMotion
                    },
                    {
                        name: "revolution",
                        value: satellite?.revAtEpoch
                    },
                    {
                        name: "bstar",
                        value: satellite?.bstar
                    },
                ]
            }
        ];
    });
}
