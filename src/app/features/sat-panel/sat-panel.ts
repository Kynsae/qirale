import { Component, computed, input, linkedSignal, signal } from "@angular/core";
import { SVGViewer } from "../../shared/ui/icon/svg-viewer";
import { Satellite } from "../satellite-catalog/domain/satellite.model";
import { AppIconName } from "../../shared/ui/icon/app-icons.data";

interface Menu {
    name: string;
    icon: AppIconName;
    items: MenuItem[];
}

interface MenuItem {
    name: string;
    value: number | string | null | undefined;
    unit?: string;
}

@Component({
    imports: [SVGViewer],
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

    protected readonly isOpen = signal<boolean>(false);

    public readonly MENUS = computed<Menu[]>(() => {
        const satellite = this._satellite();

        return [
            {
                name: "location",
                icon: "rotation",
                items: [
                    {
                        name: "latitude",
                        value: satellite?.apoapsis,
                        unit: "°"
                    },
                    {
                        name: "longitude",
                        value: satellite?.apoapsis,
                        unit: "°"
                    },
                    {
                        name: "azimut",
                        value: satellite?.apoapsis,
                        unit: "°"
                    },
                    {
                        name: "elevation",
                        value: satellite?.apoapsis,
                        unit: "°"
                    },
                    {
                        name: "speed",
                        value: satellite?.apoapsis,
                        unit: "KM/h"
                    },
                    {
                        name: "altitude",
                        value: satellite?.apoapsis,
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
                        value: satellite?.apoapsis
                    },
                    {
                        name: "uplink",
                        value: satellite?.apoapsis,
                        unit: "MHz"
                    },
                    {
                        name: "downlink",
                        value: satellite?.apoapsis,
                        unit: "MHz"
                    },
                    {
                        name: "mode",
                        value: satellite?.apoapsis
                    }
                ]
            },
            {
                name: "orbit",
                icon: "orbit",
                items: [
                    {
                        name: "orbital_regime",
                        value: satellite?.apoapsis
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
                        unit: "°"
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
                        value: satellite?.id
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
                    {
                        name: "bstar",
                        value: satellite?.bstar
                    },
                    {
                        name: "bstar",
                        value: satellite?.bstar
                    },
                    {
                        name: "bstar",
                        value: satellite?.bstar
                    },
                    {
                        name: "bstar",
                        value: satellite?.bstar
                    }
                ]
            }
        ];
    });
}
