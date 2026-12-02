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
export interface AppLoadTaskConfig {
    readonly id: string;
    readonly label: string;
    readonly weight: number;
}

/**
 * Describes the app load task contract.
 */
export interface AppLoadTask extends AppLoadTaskConfig {
    readonly progress: number;
    readonly status: "pending" | "complete" | "failed";
    readonly error?: unknown;
}

/**
 * Tracks weighted progress for the work needed to initialize the app.
 */
@Service()
export class AppLoaderManager {
    private readonly taskState = signal<readonly AppLoadTask[]>([]);

    readonly tasks = this.taskState.asReadonly();
    readonly progress = computed(() => {
        const tasks = this.taskState();
        const totalWeight = tasks.reduce((total, task) => total + task.weight, 0);
        if (totalWeight === 0) return 0;

        const completedWeight = tasks.reduce(
            (total, task) => total + task.weight * task.progress,
            0
        );
        return Math.round((completedWeight / totalWeight) * 100);
    });
    readonly isLoading = computed(() => this.taskState().some((task) => task.status === "pending"));
    readonly isComplete = computed(() => {
        const tasks = this.taskState();
        return tasks.length > 0 && tasks.every((task) => task.status === "complete");
    });

    /**
     * Defines the expected startup work before child components begin loading it.
     */
    configure(tasks: readonly AppLoadTaskConfig[]): void {
        const ids = new Set<string>();
        for (const task of tasks) {
            if (!task.id.trim()) throw new Error("App load task IDs must not be empty.");
            if (ids.has(task.id)) throw new Error(`Duplicate app load task ID: "${task.id}".`);
            if (!Number.isFinite(task.weight) || task.weight <= 0) {
                throw new Error(`App load task "${task.id}" must have a positive weight.`);
            }
            ids.add(task.id);
        }

        this.taskState.set(
            tasks.map((task) => ({
                ...task,
                progress: 0,
                status: "pending"
            }))
        );
    }

    /**
     * Reports normalized progress from 0 to 1 for a configured task.
     */
    reportProgress(id: string, progress: number): void {
        const normalizedProgress = clampProgress(progress);
        this.updateTask(id, (task) => ({
            ...task,
            progress: normalizedProgress,
            status: normalizedProgress === 1 ? "complete" : "pending"
        }));
    }

    /**
     * Marks a loading task as complete.
     */
    completeTask(id: string): void {
        this.updateTask(id, (task) => ({ ...task, progress: 1, status: "complete" }));
    }

    /**
     * Marks a loading task as failed.
     */
    failTask(id: string, error: unknown): void {
        this.updateTask(id, (task) => ({ ...task, status: "failed", error }));
    }

    /**
     * Updates task.
     */
    private updateTask(id: string, update: (task: AppLoadTask) => AppLoadTask): void {
        this.taskState.update((tasks) =>
            tasks.map((task) => (task.id === id && task.status === "pending" ? update(task) : task))
        );
    }
}

/**
 * Clamps task progress to the supported range.
 */
function clampProgress(progress: number): number {
    if (!Number.isFinite(progress)) return 0;
    return Math.min(1, Math.max(0, progress));
}
