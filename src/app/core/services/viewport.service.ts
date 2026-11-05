import { Injectable, signal } from '@angular/core';

export const DEFAULT_MOBILE_BREAKPOINT = 850;

/** Tracks viewport dimensions and whether native mobile scrolling should be used. */
@Injectable({ providedIn: 'root' })
export class ViewportService {
  public readonly width = signal(0);
  public readonly height = signal(0);
  public readonly isMobile = signal(false);

  /** Reads the initial browser viewport dimensions. */
  public init(): void {
    this.updateDimensions();
  }

  /** Refreshes dimensions and updates the mobile breakpoint state. */
  public updateDimensions(): void {
    if (typeof window === 'undefined') return;

    const width = window.innerWidth;
    this.width.set(width);
    this.height.set(window.innerHeight);
    this.isMobile.set(width <= DEFAULT_MOBILE_BREAKPOINT);
  }
}
