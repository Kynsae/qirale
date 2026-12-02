import { Component, inject } from "@angular/core";
import { AppLoaderManager } from "../../core/services/app-loader-manager";
import { BarLoader } from "../../shared/components/bar-loader/bar-loader";

/**
 * Defines the splash screen class.
 */
@Component({
    imports: [BarLoader],
    selector: "app-splash-screen",
    styleUrl: "./splash-screen.scss",
    templateUrl: "./splash-screen.html"
})
export class SplashScreen {
    protected readonly appLoaderManager = inject(AppLoaderManager);
}
