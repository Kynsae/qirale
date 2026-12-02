import { Service, signal } from "@angular/core";

/**
 * Manages sat view operations.
 */
@Service()
export class SatViewManager {
    public readonly isOpen = signal<boolean>(false);
}
