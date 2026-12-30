import { Service, computed, signal } from "@angular/core";

export const APP_LOAD_TASK_IDS = {
    satelliteCatalog: "satellite-catalog",
    mapAssets: "map-assets"
} as const;

/**
 * Describes the app load task config contract.
 */
type AppLoadTaskId = (typeof APP_LOAD_TASK_IDS)[keyof typeof APP_LOAD_TASK_IDS];

/** Tracks the work that must finish before the splash screen closes. */
@Service()
export class AppLoaderManager {
    private readonly pendingTasks = signal<ReadonlySet<string>>(new Set());
    private readonly taskStartTimes = new Map<string, number>();

    readonly isLoading = computed(() => this.pendingTasks().size > 0);

    /**
     * Defines the expected startup work before child components begin loading it.
     */
    public configure(taskIds: readonly AppLoadTaskId[]): void {
        const pendingTasks = new Set<string>();
        const configuredAt = monotonicNow();
        for (const id of taskIds) {
            if (!id.trim()) throw new Error("App load task IDs must not be empty.");
            if (pendingTasks.has(id)) throw new Error(`Duplicate app load task ID: "${id}".`);
            pendingTasks.add(id);
        }

        this.taskStartTimes.clear();
        for (const id of pendingTasks) {
            this.taskStartTimes.set(id, configuredAt);
        }
        this.pendingTasks.set(pendingTasks);
    }

    /**
     * Marks a loading task as complete.
     */
    public completeTask(id: string): void {
        this.finishTask(id, "completed");
    }

    /**
     * Marks a loading task as failed.
     */
    public failTask(id: string): void {
        this.finishTask(id, "failed");
    }

    private finishTask(id: string, result: "completed" | "failed"): void {
        const pendingTasks = this.pendingTasks();
        if (!pendingTasks.has(id)) return;

        const startedAt = this.taskStartTimes.get(id);
        if (startedAt !== undefined) {
            const durationMs = monotonicNow() - startedAt;
            console.log(`[AppLoader] Task "${id}" ${result} in ${durationMs.toFixed(2)} ms.`);
            this.taskStartTimes.delete(id);
        }

        const remainingTasks = new Set(pendingTasks);
        remainingTasks.delete(id);
        this.pendingTasks.set(remainingTasks);
    }
}

/**
 * Returns the current monotonic time in milliseconds.
 */
function monotonicNow(): number {
    return typeof performance === "undefined" ? Date.now() : performance.now();
}
