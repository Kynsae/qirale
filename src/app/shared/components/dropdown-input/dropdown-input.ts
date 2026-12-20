import { Component, input } from "@angular/core";
import { SVGViewer } from "../icon/svg-viewer";

@Component({
    imports: [SVGViewer],
    selector: "app-dropdown-input",
    styleUrl: "./dropdown-input.scss",
    templateUrl: "./dropdown-input.html"
})
export class DropdownInput {
    public readonly value = input("SELECT PROPERTY");
    public readonly isOpen = input(false);
}
