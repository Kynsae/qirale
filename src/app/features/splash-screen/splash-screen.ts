import { Component, inject } from "@angular/core";
import { AppLoaderService } from "../../shared/services/app-loader.service";

@Component({
    imports: [],
    selector: "app-splash-screen",
    styleUrl: "./splash-screen.scss",
    templateUrl: "./splash-screen.html"
})
export class SplashScreen {
    protected readonly appLoader = inject(AppLoaderService);
}
