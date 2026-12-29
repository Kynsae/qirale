import { Service, signal } from "@angular/core";

const SCREEN_WIDTH_BREAKPOINT = 845;

@Service()
export class ResponsiveManager {
    private readonly _isMobile = signal(false);

    readonly isMobile = this._isMobile.asReadonly();

    public constructor() {
        this.updateScreenSize();
        window.addEventListener("resize", this.updateScreenSize);
    }

    private readonly updateScreenSize = (): void => {
        this._isMobile.set(window.innerWidth < SCREEN_WIDTH_BREAKPOINT);
    };
}
