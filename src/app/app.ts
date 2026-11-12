import { Component } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/ui/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";

@Component({
    selector: "app-root",
    imports: [Dashboard, Tooltip, SatModelView],
    styleUrl: "./app.scss",
    templateUrl: "./app.html"
})
export class App {}
