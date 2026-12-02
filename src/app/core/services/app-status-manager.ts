import { Injectable, signal } from "@angular/core";

/**
 * Defines the app status type.
 */
export type AppStatus = {
    type: "error" | "success";
    label: string | null;
};

/**
 * Manages the current success or error status displayed in the application.
 */
@Injectable({
    providedIn: "root"
})
export class AppStatusManager {
    public readonly status = signal<AppStatus | null>(null);

    /**
     * Shows a status pill.
     * @param label - Value for label.
     */
    public show(status: AppStatus): void {
        this.status.set(status);
    }
}
