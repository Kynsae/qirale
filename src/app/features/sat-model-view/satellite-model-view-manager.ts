import { Service, signal } from "@angular/core";
import type { Satellite } from "../../core/models/satellite/satellite.model";

/**
 * Manages sat view operations.
 */
@Service()
export class SatelliteModelViewManager {
    private readonly _isOpen = signal(false);
    private readonly _selectedSatellite = signal<Satellite | null>(null);

    public readonly isOpen = this._isOpen.asReadonly();
    public readonly selectedSatellite = this._selectedSatellite.asReadonly();

    /**
     * Opens the model view for a satellite.
     */
    public openFor(satellite: Satellite): void {
        this._selectedSatellite.set(satellite);
        this._isOpen.set(true);
    }

    /**
     * Closes the model view and clears its selected satellite.
     */
    public close(): void {
        this._isOpen.set(false);
        this._selectedSatellite.set(null);
    }
}
