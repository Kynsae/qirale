import { Service, computed, signal } from "@angular/core";

/**
 * Provides the value value.
 */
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

    readonly isLoading = computed(() => this.pendingTasks().size > 0);

    /**
     * Defines the expected startup work before child components begin loading it.
     */
    configure(taskIds: readonly AppLoadTaskId[]): void {
        const pendingTasks = new Set<string>();
        for (const id of taskIds) {
            if (!id.trim()) throw new Error("App load task IDs must not be empty.");
            if (pendingTasks.has(id)) throw new Error(`Duplicate app load task ID: "${id}".`);
            pendingTasks.add(id);
        }

        this.pendingTasks.set(pendingTasks);
    }

    /**
     * Marks a loading task as complete.
     */
    completeTask(id: string): void {
        this.finishTask(id);
    }

    /**
     * Marks a loading task as failed.
     */
    failTask(id: string): void {
        this.finishTask(id);
    }

    private finishTask(id: string): void {
        const pendingTasks = this.pendingTasks();
        if (!pendingTasks.has(id)) return;

        const remainingTasks = new Set(pendingTasks);
        remainingTasks.delete(id);
        this.pendingTasks.set(remainingTasks);
    }
}
