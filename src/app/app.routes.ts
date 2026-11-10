import { Routes } from "@angular/router";
import { Dashboard } from "./features/dashboard/dashboard";

/** ROUTES */
// Application route table: load the map at the root path and redirect unknown paths there.
export const routes: Routes = [
    {
        path: "",
        component: Dashboard
    },
    { path: "**", redirectTo: "" }
];
