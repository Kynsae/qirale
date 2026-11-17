import { Service, inject, signal } from "@angular/core";
import type { GPSCoordinates } from "../models/gps-coordinates.model";
import { ModalManager } from "./modal-manager";
import { LocationRequestModal } from "../modals/location-request-modal/location-request-modal";

const STORAGE_KEY = "user-location";
const ARRAY_COORDINATE_PATTERN =
    /^\s*\[\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*\]\s*$/;
const COORDINATE_PAIR_PATTERN =
    /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*$/;

/**
 * Stores the user's decimal-degree coordinates and provides browser geolocation.
 */
@Service()
export class UserLocationService {
    /** SERVICES */
    private readonly modalManager = inject(ModalManager);

    /** SIGNALS */
    private readonly _location = signal<GPSCoordinates | null>(this.readStoredLocation());
    public readonly location = this._location.asReadonly();

    /**
     * Returns the saved location tuple, or opens the location modal when none is saved.
     *
     * @returns A [latitude, longitude] tuple, or null if the modal is dismissed.
     */
    public getPosition(): Promise<GPSCoordinates | null> {
        const position = this.location();
        if (position) return Promise.resolve(position);

        return this.modalManager.open<GPSCoordinates>(LocationRequestModal);
    }

    /**
     * Parses and saves latitude and longitude from a bracketed or comma-separated pair.
     * @param value Coordinates in [latitude, longitude] order.
     * @returns The saved [latitude, longitude] tuple rounded to five decimal places.
     */
    public setManualLocation(value: string): GPSCoordinates {
        return this.saveCoordinates(parseCoordinates(value));
    }

    /**
     * Reads the current browser position, then stores and returns it as a coordinate tuple.
     * @returns The saved [latitude, longitude] tuple rounded to five decimal places.
     * @throws {null} If location access is denied, unavailable, or times out.
     */
    public async setLocationFromBrowser(): Promise<GPSCoordinates> {
        try {
            if (typeof navigator === "undefined" || !navigator.geolocation) {
                throw null;
            }

            const position = await new Promise<GeolocationPosition>((resolve, reject) => {
                navigator.geolocation.getCurrentPosition(resolve, reject, {
                    enableHighAccuracy: true,
                    timeout: 15_000,
                    maximumAge: 60_000
                });
            });

            const coordinates: GPSCoordinates = [
                position.coords.latitude,
                position.coords.longitude
            ];
            return this.saveCoordinates(coordinates);
        } catch {
            throw null;
        }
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
        this._location.set(null);
    }

    private saveCoordinates(coordinates: GPSCoordinates): GPSCoordinates {
        const normalized = normalizeCoordinates(coordinates[0], coordinates[1]);
        localStorage.setItem(STORAGE_KEY, serializeCoordinates(normalized));
        this._location.set(normalized);
        return normalized;
    }

    private readStoredLocation(): GPSCoordinates | null {
        try {
            const value = localStorage.getItem(STORAGE_KEY);
            if (!value) return null;

            const coordinates = parseStoredCoordinates(value);
            const serialized = serializeCoordinates(coordinates);
            if (value !== serialized) {
                try {
                    localStorage.setItem(STORAGE_KEY, serialized);
                } catch {
                    // Keep the recovered location available in memory when storage is read-only.
                }
            }
            return coordinates;
        } catch {
            return null;
        }
    }
}

function parseCoordinates(value: string): GPSCoordinates {
    const match = ARRAY_COORDINATE_PATTERN.exec(value) ?? COORDINATE_PAIR_PATTERN.exec(value);
    if (!match) {
        throw new TypeError("Enter coordinates as [latitude, longitude].");
    }

    return normalizeCoordinates(Number(match[1]), Number(match[2]));
}

function parseStoredCoordinates(value: string): GPSCoordinates {
    try {
        const stored: unknown = JSON.parse(value);
        if (
            Array.isArray(stored) &&
            stored.length === 2 &&
            typeof stored[0] === "number" &&
            typeof stored[1] === "number"
        ) {
            return normalizeCoordinates(stored[0], stored[1]);
        }
    } catch {
        // Previously saved locations used a comma-separated string.
    }

    return parseCoordinates(value);
}

function normalizeCoordinates(latitude: number, longitude: number): GPSCoordinates {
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

    const roundedLatitude = Number(latitude.toFixed(5));
    const roundedLongitude = Number(longitude.toFixed(5));
    return [
        Object.is(roundedLatitude, -0) ? 0 : roundedLatitude,
        Object.is(roundedLongitude, -0) ? 0 : roundedLongitude
    ];
}

function serializeCoordinates([latitude, longitude]: GPSCoordinates): string {
    return `[${latitude.toFixed(5)}, ${longitude.toFixed(5)}]`;
}
