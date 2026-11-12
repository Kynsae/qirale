import { Service, signal } from "@angular/core";

@Service()
export class SatViewManager {
    public readonly isOpen = signal<boolean>(false);
}
