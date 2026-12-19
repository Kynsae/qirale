import { Routes } from "@angular/router";

export const routes: Routes = [
    { path: "", pathMatch: "full", children: [] },
    { path: "sat/:id", children: [] },
    { path: "**", redirectTo: "/" }
];
