import { Component } from "@angular/core";

@Component({
    imports: [],
    selector: "app-menu-bar",
    styleUrl: "./menu-bar.scss",
    templateUrl: "./menu-bar.html"
})
export class MenuBar {
    protected readonly MENUS = [
        {
            name: "file",
            childs: [
                {
                    name: "test"
                }
            ]
        },
        {
            name: "edit"
        },
        {
            name: "view"
        },
        {
            name: "help"
        }
    ];
}
