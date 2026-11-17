import { Service, computed, signal } from "@angular/core";
import { GPSCoordinates } from "../models/gps-coordinates.model";

const STORAGE_KEY = "satview.user-location";
const COORDINATE_PATTERN =
    /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*$/;

/**
 * Stores the user's decimal-degree coordinates and provides browser geolocation.
 */
@Service()
export class UserLocationService {
    private readonly locationState = signal<GPSCoordinates | null>(this.readStoredLocation());

    readonly location = this.locationState.asReadonly();
    readonly formattedLocation = computed(() => {
        const coordinates = this.locationState();
        return coordinates ? formatCoordinates(coordinates) : null;
    });

    /**
     * Accepts latitude,longitude decimal degrees and stores a six-decimal representation.
     * @param value Coordinates in latitude,longitude order.
     */
    public setManualLocation(value: string): void {
        this.saveCoordinates(parseCoordinates(value));
    }

    /**
     * Reads the current browser position, then stores and returns it as latitude,longitude.
     * @returns The saved coordinates in latitude,longitude order with six decimal places.
     */
    public async setLocationFromBrowser(): Promise<string> {
        if (typeof navigator === "undefined" || !navigator.geolocation) {
            throw new Error("Browser geolocation is not available.");
        }

        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true,
                timeout: 15_000,
                maximumAge: 60_000
            });
        });

        const coordinates = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
        };
        return this.saveCoordinates(coordinates);
    }

    /**
     * Removes the saved location and clears the in-memory location state.
     */
    public clearLocation(): void {
        try {
            localStorage.removeItem(STORAGE_KEY);
        } catch {
            // Keep the in-memory location usable when browser storage is disabled.
        }
        this.locationState.set(null);
    }

    private saveCoordinates(coordinates: GPSCoordinates): string {
        const formatted = formatCoordinates(coordinates);

        localStorage.setItem(STORAGE_KEY, formatted);

        this.locationState.set(parseCoordinates(formatted));
        return formatted;
    }

    private readStoredLocation(): GPSCoordinates | null {
        try {
            const value = localStorage.getItem(STORAGE_KEY);
            return value ? parseCoordinates(value) : null;
        } catch {
            return null;
        }
    }
}

function parseCoordinates(value: string): GPSCoordinates {
    const match = COORDINATE_PATTERN.exec(value);
    if (!match) {
        throw new TypeError(
            "Enter latitude and longitude as decimal degrees separated by a comma."
        );
    }

    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
    ) {
        throw new RangeError(
            "Latitude must be between -90 and 90 and longitude between -180 and 180."
        );
    }

    return { latitude, longitude };
}

function formatCoordinates({ latitude, longitude }: GPSCoordinates): string {
    return `${formatCoordinate(latitude)},${formatCoordinate(longitude)}`;
}

function formatCoordinate(value: number): string {
    const formatted = value.toFixed(6);
    return Number(formatted) === 0 ? "0.000000" : formatted;
}
