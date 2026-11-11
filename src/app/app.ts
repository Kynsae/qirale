import { Component } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/ui/tooltip/tooltip";

@Component({
    selector: "app-root",
    imports: [Dashboard, Tooltip],
    styleUrl: "./app.scss",
    templateUrl: "./app.html"
})
export class App {}
