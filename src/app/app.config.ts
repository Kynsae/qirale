import { ApplicationConfig, provideBrowserGlobalErrorListeners } from "@angular/core";

/** APP CONFIGURATION */
// Root Angular provider configuration for browser-wide error listeners and routing.
export const appConfig: ApplicationConfig = {
    providers: [provideBrowserGlobalErrorListeners()]
};
