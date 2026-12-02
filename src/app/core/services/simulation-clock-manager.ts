import { computed, DestroyRef, inject, Service, signal } from "@angular/core";

const PLAYBACK_RATES = [0.5, 1, 10, 50, 100, 500, 1000] as const;
// UI signal cadence; the renderer reads precise time each frame and worker sync is throttled.
const CLOCK_UPDATE_INTERVAL_MS = 1000 / 30;

/**
 * Shared simulated UTC clock for map rendering and satellite pass information.
 */
@Service()
export class SimulationClockManager {
    private readonly destroyRef = inject(DestroyRef);

    private readonly currentTimeState = signal(Date.now());
    readonly currentTime = this.currentTimeState.asReadonly();

    private readonly playingState = signal(true);
    readonly isPlaying = this.playingState.asReadonly();

    private readonly rateIndexState = signal(1);
    readonly rate = computed(() => PLAYBACK_RATES[this.rateIndexState()]);
    readonly canDecreaseRate = computed(() => this.rateIndexState() > 0);
    readonly canIncreaseRate = computed(() => this.rateIndexState() < PLAYBACK_RATES.length - 1);

    private anchorSimulationTime = this.currentTimeState();
    private anchorMonotonicTime = monotonicNow();

    /**
     * Creates a new simulation clock manager instance.
     */
    constructor() {
        const timer = window.setInterval(this.updateClock, CLOCK_UPDATE_INTERVAL_MS);
        this.destroyRef.onDestroy(() => window.clearInterval(timer));
    }

    /**
     * Toggles simulation playback.
     */
    togglePlayback(): void {
        this.synchronizeClock();
        this.playingState.update((playing) => !playing);
        this.resetAnchor();
    }

    /**
     * Decreases the simulation playback rate.
     */
    decreaseRate(): void {
        this.changeRate(-1);
    }

    /**
     * Increases the simulation playback rate.
     */
    increaseRate(): void {
        this.changeRate(1);
    }

    /**
     * Resets the current state.
     */
    reset(): void {
        const now = Date.now();
        this.anchorSimulationTime = now;
        this.anchorMonotonicTime = monotonicNow();
        this.rateIndexState.set(1);
        this.playingState.set(true);
        this.currentTimeState.set(now);
    }

    /**
     * Returns the current simulated time in milliseconds since the Unix epoch.
     */
    getCurrentTime(): number {
        return this.readCurrentTime();
    }

    /**
     * Sets the simulated UTC date while preserving the current time of day.
     */
    setDate(year: number, month: number, day: number): void {
        const date = new Date(this.readCurrentTime());
        date.setUTCFullYear(year, month, day);
        this.anchorSimulationTime = date.getTime();
        this.anchorMonotonicTime = monotonicNow();
        this.currentTimeState.set(this.anchorSimulationTime);
    }

    /**
     * Sets the simulated UTC time while preserving the current date.
     */
    setTime(hours: number, minutes: number, seconds: number): void {
        const date = new Date(this.readCurrentTime());
        date.setUTCHours(hours, minutes, seconds, 0);
        this.anchorSimulationTime = date.getTime();
        this.anchorMonotonicTime = monotonicNow();
        this.currentTimeState.set(this.anchorSimulationTime);
    }

    /**
     * Updates clock.
     */
    private readonly updateClock = (): void => {
        if (!this.playingState()) return;
        this.currentTimeState.set(this.readCurrentTime());
    };

    /**
     * Changes the simulation rate by the requested step.
     */
    private changeRate(direction: -1 | 1): void {
        this.synchronizeClock();
        const nextIndex = this.rateIndexState() + direction;
        if (nextIndex < 0 || nextIndex >= PLAYBACK_RATES.length) return;
        this.rateIndexState.set(nextIndex);
        this.resetAnchor();
    }

    /**
     * Synchronizes the simulated clock with the current playback rate.
     */
    private synchronizeClock(): void {
        this.currentTimeState.set(this.readCurrentTime());
        this.resetAnchor();
    }

    /**
     * Reads current time.
     */
    private readCurrentTime(): number {
        if (!this.playingState()) return this.currentTimeState();
        return (
            this.anchorSimulationTime + (monotonicNow() - this.anchorMonotonicTime) * this.rate()
        );
    }

    /**
     * Resets anchor.
     */
    private resetAnchor(): void {
        this.anchorSimulationTime = this.currentTimeState();
        this.anchorMonotonicTime = monotonicNow();
    }
}

/**
 * Returns the current monotonic time in milliseconds.
 */
function monotonicNow(): number {
    return typeof performance === "undefined" ? Date.now() : performance.now();
}
