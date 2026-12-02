import { Service, inject, signal } from "@angular/core";
import type { GPSCoordinates } from "../models/geo/gps-coordinates.model";
import {
    normalizeGpsCoordinates,
    parseGpsCoordinates,
    parseStoredGpsCoordinates,
    serializeGpsCoordinates
} from "../utils/gps-coordinates";
import { ModalManager } from "./modal-manager";
import { LocationRequestModal } from "../../shared/modals/location-request-modal/location-request-modal";

const STORAGE_KEY = "user-location";

/**
 * Stores the user's decimal-degree coordinates and provides browser geolocation.
 */
@Service()
export class UserLocationManager {
    /**
     * SERVICES
     */
    private readonly modalManager = inject(ModalManager);

    /**
     * SIGNALS
     */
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

        return this.modalManager.open(LocationRequestModal, {
            onAskLocation: () => this.setLocationFromBrowser(),
            onSetLocation: (value: string) => this.setManualLocation(value)
        });
    }

    /**
     * Parses and saves coordinates in any supported decimal or DMS format.
     * @param value GPS coordinates in latitude, longitude order.
     * @returns The saved [latitude, longitude] tuple rounded to five decimal places.
     */
    private async setManualLocation(value: string): Promise<GPSCoordinates> {
        return this.saveCoordinates(parseGpsCoordinates(value));
    }

    /**
     * Reads the current browser position, then stores and returns it as a coordinate tuple.
     * @returns The saved [latitude, longitude] tuple rounded to five decimal places.
     * @throws {null} If location access is denied, unavailable, or times out.
     */
    private async setLocationFromBrowser(): Promise<GPSCoordinates> {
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
     * Saves coordinates.
     */
    private saveCoordinates(coordinates: GPSCoordinates): GPSCoordinates {
        const normalized = normalizeGpsCoordinates(coordinates[0], coordinates[1]);
        localStorage.setItem(STORAGE_KEY, serializeGpsCoordinates(normalized));
        this._location.set(normalized);
        return normalized;
    }

    /**
     * Reads stored location.
     */
    private readStoredLocation(): GPSCoordinates | null {
        try {
            const value = localStorage.getItem(STORAGE_KEY);
            if (!value) return null;

            const coordinates = parseStoredGpsCoordinates(value);
            const serialized = serializeGpsCoordinates(coordinates);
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
