import { Component, signal, viewChild } from '@angular/core';
import { MapRenderer } from './map-renderer';
import * as i0 from "@angular/core";
const _c0 = ["mapCanvas"];
function App_Conditional_10_Template(rf, ctx) { if (rf & 1) {
    i0.ɵɵdomElementStart(0, "p", 7);
    i0.ɵɵtext(1);
    i0.ɵɵdomElementEnd();
} if (rf & 2) {
    const ctx_r0 = i0.ɵɵnextContext();
    i0.ɵɵadvance();
    i0.ɵɵtextInterpolate(ctx_r0.status());
} }
export class App {
    mode = signal('globe', /* @ts-ignore */
    ...(ngDevMode ? [{ debugName: "mode" }] : /* istanbul ignore next */ []));
    status = signal('Loading map data…', /* @ts-ignore */
    ...(ngDevMode ? [{ debugName: "status" }] : /* istanbul ignore next */ []));
    mapCanvas = viewChild.required('mapCanvas', /* @ts-ignore */
    ...(ngDevMode ? [{ debugName: "mapCanvas" }] : /* istanbul ignore next */ []));
    renderer;
    ngAfterViewInit() {
        try {
            this.renderer = new MapRenderer(this.mapCanvas().nativeElement, (message) => {
                this.status.set(message);
            });
            const dataUrl = new URL('data/ne_50m_admin_0_countries.shp', document.baseURI).toString();
            void this.renderer.loadLandData(dataUrl)
                .then(() => this.status.set(''))
                .catch((error) => {
                console.error('Could not load the local map data.', error);
                this.status.set('Map data could not be loaded.');
            });
        }
        catch (error) {
            console.error('Could not start the WebGL2 map viewer.', error);
            this.status.set('WebGL2 is unavailable.');
        }
    }
    ngOnDestroy() {
        this.renderer?.destroy();
    }
    toggleMode() {
        const nextMode = this.mode() === 'globe' ? 'mercator' : 'globe';
        this.mode.set(nextMode);
        this.renderer?.setMode(nextMode);
    }
    zoomIn() {
        this.renderer?.zoomIn();
    }
    zoomOut() {
        this.renderer?.zoomOut();
    }
    static ɵfac = function App_Factory(__ngFactoryType__) { return new (__ngFactoryType__ || App)(); };
    static ɵcmp = /*@__PURE__*/ i0.ɵɵdefineComponent({ type: App, selectors: [["app-root"]], viewQuery: function App_Query(rf, ctx) { if (rf & 1) {
            i0.ɵɵviewQuerySignal(ctx.mapCanvas, _c0, 5);
        } if (rf & 2) {
            i0.ɵɵqueryAdvance();
        } }, decls: 11, vars: 5, consts: [["mapCanvas", ""], ["aria-label", "Map viewer", 1, "viewer"], [1, "viewer__canvas"], ["type", "button", 1, "viewer__mode-switch", 3, "click"], ["role", "group", "aria-label", "Zoom controls", 1, "viewer__zoom-controls"], ["type", "button", "aria-label", "Zoom in", 1, "viewer__zoom-button", 3, "click"], ["type", "button", "aria-label", "Zoom out", 1, "viewer__zoom-button", 3, "click"], ["role", "status", 1, "viewer__status"]], template: function App_Template(rf, ctx) { if (rf & 1) {
            i0.ɵɵdomElementStart(0, "main", 1);
            i0.ɵɵdomElement(1, "canvas", 2, 0);
            i0.ɵɵdomElementStart(3, "button", 3);
            i0.ɵɵdomListener("click", function App_Template_button_click_3_listener() { return ctx.toggleMode(); });
            i0.ɵɵtext(4);
            i0.ɵɵdomElementEnd();
            i0.ɵɵdomElementStart(5, "div", 4)(6, "button", 5);
            i0.ɵɵdomListener("click", function App_Template_button_click_6_listener() { return ctx.zoomIn(); });
            i0.ɵɵtext(7, "+");
            i0.ɵɵdomElementEnd();
            i0.ɵɵdomElementStart(8, "button", 6);
            i0.ɵɵdomListener("click", function App_Template_button_click_8_listener() { return ctx.zoomOut(); });
            i0.ɵɵtext(9, "\u2212");
            i0.ɵɵdomElementEnd()();
            i0.ɵɵconditionalCreate(10, App_Conditional_10_Template, 2, 1, "p", 7);
            i0.ɵɵdomElementEnd();
        } if (rf & 2) {
            i0.ɵɵadvance();
            i0.ɵɵattribute("aria-label", ctx.mode() === "globe" ? "World map. Drag to rotate and scroll to zoom the globe." : "World map. Drag to pan and scroll to zoom the Mercator map.");
            i0.ɵɵadvance(2);
            i0.ɵɵattribute("aria-pressed", ctx.mode() === "mercator")("aria-label", ctx.mode() === "globe" ? "Current view: 3D Globe. Switch to 2D Mercator." : "Current view: 2D Mercator. Switch to 3D Globe.");
            i0.ɵɵadvance();
            i0.ɵɵtextInterpolate1(" ", ctx.mode() === "globe" ? "3D Globe" : "2D Mercator", " ");
            i0.ɵɵadvance(6);
            i0.ɵɵconditional(ctx.status() ? 10 : -1);
        } }, styles: ["[_nghost-%COMP%] {\n  display: block;\n  width: 100%;\n  height: 100%;\n}\n\n.viewer[_ngcontent-%COMP%] {\n  position: relative;\n  width: 100%;\n  height: 100dvh;\n  min-height: 320px;\n  overflow: hidden;\n  background: #030b10;\n}\n\n.viewer__canvas[_ngcontent-%COMP%] {\n  position: absolute;\n  inset: 0;\n  display: block;\n  width: 100%;\n  height: 100%;\n  touch-action: none;\n  cursor: grab;\n}\n\n.viewer__canvas.is-dragging[_ngcontent-%COMP%] {\n  cursor: grabbing;\n}\n\n.viewer__mode-switch[_ngcontent-%COMP%] {\n  position: absolute;\n  top: 1.25rem;\n  right: 1.25rem;\n  min-width: 8.8rem;\n  min-height: 2.8rem;\n  padding: 0.7rem 1rem;\n  border: 1px solid rgb(226 238 232 / 22%);\n  border-radius: 999px;\n  color: #e9f0e9;\n  background: rgb(10 26 31 / 82%);\n  box-shadow: 0 8px 28px rgb(0 0 0 / 18%);\n  font: inherit;\n  font-size: 0.875rem;\n  font-weight: 600;\n  letter-spacing: 0.01em;\n  cursor: pointer;\n  backdrop-filter: blur(12px);\n  transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;\n}\n\n.viewer__mode-switch[_ngcontent-%COMP%]:hover {\n  border-color: rgb(226 238 232 / 42%);\n  background: rgb(16 39 44 / 94%);\n}\n\n.viewer__mode-switch[_ngcontent-%COMP%]:active {\n  transform: scale(0.98);\n}\n\n.viewer__mode-switch[_ngcontent-%COMP%]:focus-visible {\n  outline: 2px solid #dce9d7;\n  outline-offset: 3px;\n}\n\n.viewer__zoom-controls[_ngcontent-%COMP%] {\n  position: absolute;\n  top: 5rem;\n  right: 1.25rem;\n  display: grid;\n  gap: 0.5rem;\n}\n\n.viewer__zoom-button[_ngcontent-%COMP%] {\n  display: grid;\n  width: 2.8rem;\n  height: 2.8rem;\n  place-items: center;\n  padding: 0;\n  border: 1px solid rgb(226 238 232 / 22%);\n  border-radius: 50%;\n  color: #e9f0e9;\n  background: rgb(10 26 31 / 82%);\n  box-shadow: 0 8px 28px rgb(0 0 0 / 18%);\n  font: inherit;\n  font-size: 1.25rem;\n  font-weight: 500;\n  cursor: pointer;\n  backdrop-filter: blur(12px);\n  transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;\n}\n\n.viewer__zoom-button[_ngcontent-%COMP%]:hover {\n  border-color: rgb(226 238 232 / 42%);\n  background: rgb(16 39 44 / 94%);\n}\n\n.viewer__zoom-button[_ngcontent-%COMP%]:active {\n  transform: scale(0.96);\n}\n\n.viewer__zoom-button[_ngcontent-%COMP%]:focus-visible {\n  outline: 2px solid #dce9d7;\n  outline-offset: 3px;\n}\n\n.viewer__status[_ngcontent-%COMP%] {\n  position: absolute;\n  top: 50%;\n  left: 50%;\n  margin: 0;\n  padding: 0.65rem 0.9rem;\n  transform: translate(-50%, -50%);\n  border: 1px solid rgb(226 238 232 / 16%);\n  border-radius: 0.75rem;\n  color: #d9e6df;\n  background: rgb(10 26 31 / 88%);\n  font-size: 0.875rem;\n  text-align: center;\n  pointer-events: none;\n}\n\n@media (max-width: 600px) {\n  .viewer__mode-switch[_ngcontent-%COMP%] {\n    top: 0.9rem;\n    right: 0.9rem;\n  }\n\n  .viewer__zoom-controls[_ngcontent-%COMP%] {\n    top: 4.2rem;\n    right: 0.9rem;\n  }\n}"] });
}
(() => { (typeof ngDevMode === "undefined" || ngDevMode) && i0.ɵsetClassMetadata(App, [{
        type: Component,
        args: [{ selector: 'app-root', template: "<main class=\"viewer\" aria-label=\"Map viewer\">\n  <canvas\n    #mapCanvas\n    class=\"viewer__canvas\"\n    [attr.aria-label]=\"mode() === 'globe' ? 'World map. Drag to rotate and scroll to zoom the globe.' : 'World map. Drag to pan and scroll to zoom the Mercator map.'\"\n  ></canvas>\n\n  <button\n    class=\"viewer__mode-switch\"\n    type=\"button\"\n    [attr.aria-pressed]=\"mode() === 'mercator'\"\n    [attr.aria-label]=\"mode() === 'globe' ? 'Current view: 3D Globe. Switch to 2D Mercator.' : 'Current view: 2D Mercator. Switch to 3D Globe.'\"\n    (click)=\"toggleMode()\"\n  >\n    {{ mode() === 'globe' ? '3D Globe' : '2D Mercator' }}\n  </button>\n\n  <div class=\"viewer__zoom-controls\" role=\"group\" aria-label=\"Zoom controls\">\n    <button class=\"viewer__zoom-button\" type=\"button\" aria-label=\"Zoom in\" (click)=\"zoomIn()\">+</button>\n    <button class=\"viewer__zoom-button\" type=\"button\" aria-label=\"Zoom out\" (click)=\"zoomOut()\">\u2212</button>\n  </div>\n\n  @if (status()) {\n    <p class=\"viewer__status\" role=\"status\">{{ status() }}</p>\n  }\n</main>\n", styles: [":host {\n  display: block;\n  width: 100%;\n  height: 100%;\n}\n\n.viewer {\n  position: relative;\n  width: 100%;\n  height: 100dvh;\n  min-height: 320px;\n  overflow: hidden;\n  background: #030b10;\n}\n\n.viewer__canvas {\n  position: absolute;\n  inset: 0;\n  display: block;\n  width: 100%;\n  height: 100%;\n  touch-action: none;\n  cursor: grab;\n}\n\n.viewer__canvas.is-dragging {\n  cursor: grabbing;\n}\n\n.viewer__mode-switch {\n  position: absolute;\n  top: 1.25rem;\n  right: 1.25rem;\n  min-width: 8.8rem;\n  min-height: 2.8rem;\n  padding: 0.7rem 1rem;\n  border: 1px solid rgb(226 238 232 / 22%);\n  border-radius: 999px;\n  color: #e9f0e9;\n  background: rgb(10 26 31 / 82%);\n  box-shadow: 0 8px 28px rgb(0 0 0 / 18%);\n  font: inherit;\n  font-size: 0.875rem;\n  font-weight: 600;\n  letter-spacing: 0.01em;\n  cursor: pointer;\n  backdrop-filter: blur(12px);\n  transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;\n}\n\n.viewer__mode-switch:hover {\n  border-color: rgb(226 238 232 / 42%);\n  background: rgb(16 39 44 / 94%);\n}\n\n.viewer__mode-switch:active {\n  transform: scale(0.98);\n}\n\n.viewer__mode-switch:focus-visible {\n  outline: 2px solid #dce9d7;\n  outline-offset: 3px;\n}\n\n.viewer__zoom-controls {\n  position: absolute;\n  top: 5rem;\n  right: 1.25rem;\n  display: grid;\n  gap: 0.5rem;\n}\n\n.viewer__zoom-button {\n  display: grid;\n  width: 2.8rem;\n  height: 2.8rem;\n  place-items: center;\n  padding: 0;\n  border: 1px solid rgb(226 238 232 / 22%);\n  border-radius: 50%;\n  color: #e9f0e9;\n  background: rgb(10 26 31 / 82%);\n  box-shadow: 0 8px 28px rgb(0 0 0 / 18%);\n  font: inherit;\n  font-size: 1.25rem;\n  font-weight: 500;\n  cursor: pointer;\n  backdrop-filter: blur(12px);\n  transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;\n}\n\n.viewer__zoom-button:hover {\n  border-color: rgb(226 238 232 / 42%);\n  background: rgb(16 39 44 / 94%);\n}\n\n.viewer__zoom-button:active {\n  transform: scale(0.96);\n}\n\n.viewer__zoom-button:focus-visible {\n  outline: 2px solid #dce9d7;\n  outline-offset: 3px;\n}\n\n.viewer__status {\n  position: absolute;\n  top: 50%;\n  left: 50%;\n  margin: 0;\n  padding: 0.65rem 0.9rem;\n  transform: translate(-50%, -50%);\n  border: 1px solid rgb(226 238 232 / 16%);\n  border-radius: 0.75rem;\n  color: #d9e6df;\n  background: rgb(10 26 31 / 88%);\n  font-size: 0.875rem;\n  text-align: center;\n  pointer-events: none;\n}\n\n@media (max-width: 600px) {\n  .viewer__mode-switch {\n    top: 0.9rem;\n    right: 0.9rem;\n  }\n\n  .viewer__zoom-controls {\n    top: 4.2rem;\n    right: 0.9rem;\n  }\n}\n"] }]
    }], null, { mapCanvas: [{ type: i0.ViewChild, args: ['mapCanvas', { isSignal: true }] }] }); })();
(() => { (typeof ngDevMode === "undefined" || ngDevMode) && i0.ɵsetClassDebugInfo(App, { className: "App", filePath: "src/app/app.ts", lineNumber: 9 }); })();
