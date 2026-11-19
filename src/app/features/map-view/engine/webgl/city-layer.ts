import type { MapShaderSources } from "../assets/map-assets.model";
import type { MapCity } from "../../models/map-city.model";
import { mercatorY } from "../geometry/projection";
import type { MapCameraView } from "./map-camera";
import { createShaderProgram } from "./shader-program";
import { WebGLBindings } from "./webgl-bindings";
import { MAP_BORDER_COLOR } from "./map-colors";

const CITY_VERTEX_STRIDE_FLOATS = 6;
const CITY_VERTEX_STRIDE_BYTES = CITY_VERTEX_STRIDE_FLOATS * Float32Array.BYTES_PER_ELEMENT;
const CITY_LABEL_FONT_SIZE = 10;
const CITY_LABEL_OFFSET_Y = 6;
const CITY_LABEL_COLLISION_CELL_SIZE = 64;
const CITY_LABEL_COLLISION_PADDING = 5;

interface RenderCity {
    name: string;
    scaleRank: number;
    globeX: number;
    globeY: number;
    globeZ: number;
    longitude: number;
    mercatorY: number;
}

interface ScreenPoint {
    x: number;
    y: number;
}

interface LabelBounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/** Renders static populated-place markers and adaptively decluttered screen-space labels. */
export class CityLayer {
    private readonly vertexArray: WebGLVertexArrayObject;
    private readonly positionBuffer: WebGLBuffer;
    private readonly labelContext: CanvasRenderingContext2D;
    private readonly fontFamily: string;
    private readonly labelColor: string;
    private readonly labelOutlineColor: string;
    private program?: WebGLProgram;
    private cities: RenderCity[] = [];
    private labelsEnabled = true;
    private labelCanvasHasContent = false;
    private lastLabelViewSignature = "";

    constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly labelsCanvas: HTMLCanvasElement,
        styleSource: HTMLElement,
        private readonly bindings: WebGLBindings,
        private readonly onInvalidate: () => void
    ) {
        const vertexArray = gl.createVertexArray();
        const positionBuffer = gl.createBuffer();
        if (!vertexArray || !positionBuffer) {
            if (vertexArray) gl.deleteVertexArray(vertexArray);
            if (positionBuffer) gl.deleteBuffer(positionBuffer);
            throw new Error("Could not allocate the populated places map layer.");
        }
        this.vertexArray = vertexArray;
        this.positionBuffer = positionBuffer;

        const context = labelsCanvas.getContext("2d");
        if (!context) {
            gl.deleteVertexArray(vertexArray);
            gl.deleteBuffer(positionBuffer);
            throw new Error("Could not create the populated places label canvas.");
        }
        this.labelContext = context;

        const style = window.getComputedStyle(styleSource);
        const rootStyle = window.getComputedStyle(document.documentElement);
        this.fontFamily = style.fontFamily || "sans-serif";
        this.labelColor =
            rootStyle.getPropertyValue("--surface-800").trim() || "rgba(255, 255, 255, 0.94)";
        this.labelOutlineColor = rootStyle.getPropertyValue("--surface-000").trim() || "#000000";

        gl.bindVertexArray(vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
        this.bindAttribute(0, 3, 0);
        this.bindAttribute(1, 2, 3 * Float32Array.BYTES_PER_ELEMENT);
        this.bindAttribute(2, 1, 5 * Float32Array.BYTES_PER_ELEMENT);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }

    loadAssets(cities: readonly MapCity[], shaders: MapShaderSources): void {
        if (this.program) this.gl.deleteProgram(this.program);
        this.program = createShaderProgram(this.gl, shaders.cityVertex, shaders.cityFragment);
        this.cities = cities
            .map((city) => {
                const latitude = (city.latitude * Math.PI) / 180;
                const longitude = (city.longitude * Math.PI) / 180;
                const cosLatitude = Math.cos(latitude);
                return {
                    name: city.name,
                    scaleRank: city.scaleRank,
                    globeX: cosLatitude * Math.sin(longitude),
                    globeY: Math.sin(latitude),
                    globeZ: cosLatitude * Math.cos(longitude),
                    longitude,
                    mercatorY: mercatorY(city.latitude)
                };
            })
            .sort((first, second) => first.scaleRank - second.scaleRank);

        const vertices = new Float32Array(this.cities.length * CITY_VERTEX_STRIDE_FLOATS);
        for (let index = 0; index < this.cities.length; index += 1) {
            const city = this.cities[index]!;
            const offset = index * CITY_VERTEX_STRIDE_FLOATS;
            vertices[offset] = city.globeX;
            vertices[offset + 1] = city.globeY;
            vertices[offset + 2] = city.globeZ;
            vertices[offset + 3] = city.longitude;
            vertices[offset + 4] = city.mercatorY;
            vertices[offset + 5] = city.scaleRank;
        }

        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.positionBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, vertices, this.gl.STATIC_DRAW);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
        this.lastLabelViewSignature = "";
        this.onInvalidate();
    }

    setLabelsEnabled(enabled: boolean): void {
        if (this.labelsEnabled === enabled) return;
        this.labelsEnabled = enabled;
        this.lastLabelViewSignature = "";
        this.onInvalidate();
    }

    drawMarkers(view: MapCameraView): void {
        const program = this.program;
        if (!program || this.cities.length === 0) return;

        this.gl.useProgram(program);
        this.bindings.setUniform1i(program, "u_isGlobe", view.mode === "globe" ? 1 : 0);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, view.centerLatitude);
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        this.bindings.setUniform1f(program, "u_pixelRatio", view.pixelRatio);
        this.bindings.setUniform4f(program, "u_color", MAP_BORDER_COLOR);

        this.gl.bindVertexArray(this.vertexArray);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        for (const wrapOffset of view.mode === "globe" ? [0] : view.wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", wrapOffset);
            this.gl.drawArrays(this.gl.POINTS, 0, this.cities.length);
        }
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
    }

    drawLabels(view: MapCameraView): void {
        const context = this.labelContext;
        if (this.labelsCanvas.width !== view.width || this.labelsCanvas.height !== view.height) {
            this.labelsCanvas.width = view.width;
            this.labelsCanvas.height = view.height;
            this.lastLabelViewSignature = "";
            this.labelCanvasHasContent = false;
        }

        if (!this.labelsEnabled || this.cities.length === 0) {
            if (this.labelCanvasHasContent) {
                context.clearRect(0, 0, view.width, view.height);
                this.labelCanvasHasContent = false;
            }
            return;
        }

        const signature = labelViewSignature(view);
        if (signature === this.lastLabelViewSignature) return;

        context.clearRect(0, 0, view.width, view.height);
        context.font = `${CITY_LABEL_FONT_SIZE * view.pixelRatio}px ${this.fontFamily}`;
        context.textAlign = "center";
        context.textBaseline = "bottom";
        context.lineJoin = "round";
        context.lineWidth = 3 * view.pixelRatio;
        context.strokeStyle = this.labelOutlineColor;
        context.fillStyle = this.labelColor;

        const collisionCells = new Map<string, LabelBounds[]>();
        const placedLabels: Array<{ city: RenderCity; point: ScreenPoint }> = [];
        const padding = view.pixelRatio * CITY_LABEL_COLLISION_PADDING;
        const offsetY = CITY_LABEL_OFFSET_Y * view.pixelRatio;
        const labelHeight = (CITY_LABEL_FONT_SIZE + 2) * view.pixelRatio;
        const maximumScaleRank = maximumVisibleScaleRank(view.zoom);

        for (const city of this.cities) {
            if (city.scaleRank > maximumScaleRank) break;
            const point = this.project(city, view);
            if (!point) continue;

            const textWidth = context.measureText(city.name).width;
            const labelY = point.y - offsetY;
            const bounds: LabelBounds = {
                left: point.x - textWidth / 2 - padding,
                top: labelY - labelHeight - padding,
                right: point.x + textWidth / 2 + padding,
                bottom: labelY + padding
            };
            if (
                bounds.left < 0 ||
                bounds.top < 0 ||
                bounds.right > view.width ||
                bounds.bottom > view.height ||
                hasCollision(bounds, collisionCells, view.pixelRatio)
            ) {
                continue;
            }

            addToCollisionCells(bounds, collisionCells, view.pixelRatio);
            placedLabels.push({ city, point });
        }

        for (const { city, point } of placedLabels) {
            const labelY = point.y - offsetY;
            context.strokeText(city.name, point.x, labelY);
            context.fillText(city.name, point.x, labelY);
        }

        this.labelCanvasHasContent = placedLabels.length > 0;
        this.lastLabelViewSignature = signature;
    }

    destroy(): void {
        this.gl.deleteVertexArray(this.vertexArray);
        this.gl.deleteBuffer(this.positionBuffer);
        if (this.program) this.gl.deleteProgram(this.program);
        this.labelContext.clearRect(0, 0, this.labelsCanvas.width, this.labelsCanvas.height);
    }

    private bindAttribute(location: number, size: number, offset: number): void {
        this.gl.enableVertexAttribArray(location);
        this.gl.vertexAttribPointer(
            location,
            size,
            this.gl.FLOAT,
            false,
            CITY_VERTEX_STRIDE_BYTES,
            offset
        );
    }

    private project(city: RenderCity, view: MapCameraView): ScreenPoint | null {
        if (view.mode === "globe") {
            const rotation = view.rotation;
            const viewX =
                rotation[0]! * city.globeX +
                rotation[3]! * city.globeY +
                rotation[6]! * city.globeZ;
            const viewY =
                rotation[1]! * city.globeX +
                rotation[4]! * city.globeY +
                rotation[7]! * city.globeZ;
            const viewZ =
                rotation[2]! * city.globeX +
                rotation[5]! * city.globeY +
                rotation[8]! * city.globeZ;
            const projectedRadiusSquared = viewX ** 2 + viewY ** 2;
            const visibleSurfaceZ = Math.sqrt(Math.max(0, 1 - projectedRadiusSquared));
            if (viewZ < visibleSurfaceZ - 0.0001) return null;

            return {
                x:
                    (viewX * view.globeScaleX * view.width) / 2 +
                    view.width / 2 +
                    view.centerOffsetX,
                y:
                    view.height / 2 -
                    (viewY * view.globeScaleY * view.height) / 2 -
                    view.centerOffsetY
            };
        }

        let closest: ScreenPoint | null = null;
        let closestDistanceSquared = Number.POSITIVE_INFINITY;
        for (const wrapOffset of view.wrapOffsets) {
            const relativeLongitude = city.longitude + wrapOffset - view.centerLongitude;
            if (Math.abs(relativeLongitude) > Math.PI + 0.000001) continue;

            const candidate = {
                x:
                    (relativeLongitude * view.mapScaleX * view.width) / 2 +
                    view.width / 2 +
                    view.centerOffsetX,
                y:
                    view.height / 2 -
                    ((city.mercatorY - view.centerMercatorY) * view.mapScaleY * view.height) / 2 -
                    view.centerOffsetY
            };
            const centerDistanceSquared =
                (candidate.x - (view.width / 2 + view.centerOffsetX)) ** 2 +
                (candidate.y - (view.height / 2 - view.centerOffsetY)) ** 2;
            if (centerDistanceSquared < closestDistanceSquared) {
                closest = candidate;
                closestDistanceSquared = centerDistanceSquared;
            }
        }
        if (
            !closest ||
            closest.x < 0 ||
            closest.x > view.width ||
            closest.y < 0 ||
            closest.y > view.height
        ) {
            return null;
        }
        return closest;
    }
}

function labelViewSignature(view: MapCameraView): string {
    return [
        view.mode,
        view.zoom,
        view.width,
        view.height,
        view.pixelRatio,
        view.centerOffsetX,
        view.centerOffsetY,
        view.centerLongitude,
        view.centerLatitude,
        view.mapScaleX,
        view.mapScaleY,
        view.globeScaleX,
        view.globeScaleY,
        view.centerMercatorY,
        view.wrapOffsets.join(",")
    ].join("|");
}

function maximumVisibleScaleRank(zoom: number): number {
    if (zoom < 2.0) return -1;
    if (zoom < 3.0) return 0;
    if (zoom < 5.0) return 1;
    if (zoom < 7.0) return 3;
    if (zoom < 8) return 6;
    return Number.POSITIVE_INFINITY;
}

function hasCollision(
    bounds: LabelBounds,
    cells: Map<string, LabelBounds[]>,
    pixelRatio: number
): boolean {
    const cellSize = CITY_LABEL_COLLISION_CELL_SIZE * pixelRatio;
    const minColumn = Math.floor(bounds.left / cellSize);
    const maxColumn = Math.floor(bounds.right / cellSize);
    const minRow = Math.floor(bounds.top / cellSize);
    const maxRow = Math.floor(bounds.bottom / cellSize);

    for (let row = minRow; row <= maxRow; row += 1) {
        for (let column = minColumn; column <= maxColumn; column += 1) {
            const existingBounds = cells.get(`${column}:${row}`);
            if (existingBounds?.some((existing) => rectanglesOverlap(bounds, existing))) {
                return true;
            }
        }
    }
    return false;
}

function addToCollisionCells(
    bounds: LabelBounds,
    cells: Map<string, LabelBounds[]>,
    pixelRatio: number
): void {
    const cellSize = CITY_LABEL_COLLISION_CELL_SIZE * pixelRatio;
    const minColumn = Math.floor(bounds.left / cellSize);
    const maxColumn = Math.floor(bounds.right / cellSize);
    const minRow = Math.floor(bounds.top / cellSize);
    const maxRow = Math.floor(bounds.bottom / cellSize);

    for (let row = minRow; row <= maxRow; row += 1) {
        for (let column = minColumn; column <= maxColumn; column += 1) {
            const key = `${column}:${row}`;
            const cell = cells.get(key);
            if (cell) cell.push(bounds);
            else cells.set(key, [bounds]);
        }
    }
}

function rectanglesOverlap(first: LabelBounds, second: LabelBounds): boolean {
    return (
        first.left < second.right &&
        first.right > second.left &&
        first.top < second.bottom &&
        first.bottom > second.top
    );
}
