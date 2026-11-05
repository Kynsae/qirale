import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import Lenis from 'lenis';
import { ViewportService } from './viewport.service';

/** Provides one application-wide Lenis instance and reactive scroll metrics. */
@Injectable({ providedIn: 'root' })
export class ScrollManager implements OnDestroy {
  private readonly viewportService = inject(ViewportService);
  private readonly _actualScroll = signal(0);
  private readonly _limit = signal(0);
  private readonly nestedWrappers = new WeakSet<HTMLElement>();
  private readonly nestedLenisInstances = new Set<Lenis>();
  private lenis: Lenis | null = null;
  private nativeScrollListener?: () => void;
  private initialized = false;

  /** Current scroll position, exposed as a readonly signal. */
  public readonly actualScroll = this._actualScroll.asReadonly();

  /** Maximum scroll position, exposed as a readonly signal. */
  public readonly limit = this._limit.asReadonly();

  /** Initializes global smooth scrolling on desktop or native scrolling on mobile. */
  public init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    if (this.viewportService.isMobile()) {
      this.initNativeScroll();
      return;
    }

    this.lenis = new Lenis({
      autoRaf: true,
      lerp: 0.1,
      prevent: (node) => this.nestedWrappers.has(node),
    });

    this.lenis.on('scroll', (lenis) => {
      this._actualScroll.set(lenis.animatedScroll);
      this._limit.set(lenis.limit);
    });
  }

  /** Stops desktop Lenis scrolling until {@link start} is called. */
  public stop(): void {
    this.lenis?.stop();
  }

  /** Resumes desktop Lenis scrolling after {@link stop}. */
  public start(): void {
    this.lenis?.start();
  }

  /**
   * Attaches a Lenis instance to a nested scroll container on desktop.
   * The global instance yields wheel and touch input to this wrapper.
   * @param wrapper Element that owns the nested scrolling.
   * @param content Element containing the nested scroll content.
   * @returns A cleanup callback for the nested Lenis instance.
   */
  public attachNestedScroller(wrapper: HTMLElement, content: HTMLElement): () => void {
    if (this.viewportService.isMobile()) return () => {};

    this.nestedWrappers.add(wrapper);
    const lenis = new Lenis({
      wrapper,
      content,
      eventsTarget: wrapper,
      autoRaf: true,
      lerp: 0.1,
    });
    this.nestedLenisInstances.add(lenis);

    return (): void => {
      lenis.destroy();
      this.nestedLenisInstances.delete(lenis);
    };
  }

  /** Releases the Lenis instance or native scroll listener at app teardown. */
  public ngOnDestroy(): void {
    this.lenis?.destroy();
    this.nestedLenisInstances.forEach((lenis) => lenis.destroy());
    this.nestedLenisInstances.clear();
    if (this.nativeScrollListener && typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.nativeScrollListener);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('native-scroll');
    }
  }

  /** Sets the native mobile mode and keeps its scroll metrics current. */
  private initNativeScroll(): void {
    document.documentElement.classList.add('native-scroll');

    this.nativeScrollListener = (): void => {
      this._actualScroll.set(window.scrollY);
      this._limit.set(
        document.documentElement.scrollHeight - window.innerHeight,
      );
    };

    this.nativeScrollListener();
    window.addEventListener('scroll', this.nativeScrollListener, { passive: true });
  }
}
