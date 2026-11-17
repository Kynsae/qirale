import { Component } from "@angular/core";
import { Dashboard } from "./features/dashboard/dashboard";
import { Tooltip } from "./shared/ui/tooltip/tooltip";
import { SatModelView } from "./features/sat-model-view/sat-model-view";
import { ModalHost } from "./features/modal-host/modal-host";
import { StatusPill } from "./shared/ui/status-pill/status-pill";

@Component({
    selector: "app-root",
    imports: [Dashboard, Tooltip, SatModelView, ModalHost, StatusPill],
    styleUrl: "./app.scss",
    templateUrl: "./app.html"
})
export class App {}
