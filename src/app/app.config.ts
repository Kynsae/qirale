import { ApplicationConfig, provideBrowserGlobalErrorListeners } from "@angular/core";

/**
 * Application-wide Angular providers.
 */
export const appConfig: ApplicationConfig = {
    providers: [provideBrowserGlobalErrorListeners()]
};
