import { MAX_CITY_SCALE_RANK, type MapCity } from "../../models/map-city.model";
import type { MapCountryLabel } from "../../models/map-country-label.model";
import { mercatorY } from "../geometry/projection";
import type { MapCameraView } from "./map-camera";
import type { SatelliteCoveragePosition } from "./satellite-coverage-layer";

const CITY_LABEL_FONT_SIZE = 10;
const CITY_LABEL_OPACITY = 0.8;
const CITY_LABEL_OFFSET_Y = 6;
const CITY_LABEL_COLLISION_CELL_SIZE = 64;
const CITY_LABEL_COLLISION_PADDING = 5;
const LABEL_SPRITE_CACHE_LIMIT = 2048;
const IMPACT_AREA_LABEL_FONT_SIZE = 12;
const IMPACT_AREA_LABEL_LINE_SPACING = 13;
const COUNTRY_LABEL_FONT_SIZE = 11;
const COUNTRY_LABEL_COLLISION_PADDING = 5;
const CITY_LABEL_ZOOM = {
    first: 3.5,
    second: 4.5,
    detailed: 6.5,
    all: 8.5
} as const;
const COUNTRY_LABEL_ZOOM = {
    first: 2,
    second: 4,
    detailed: 6,
    all: 8.5
} as const;

/**
 * Describes the render location contract.
 */
interface RenderLocation {
    name: string;
    globeX: number;
    globeY: number;
    globeZ: number;
    longitude: number;
    mercatorY: number;
}

/**
 * Describes the render city contract.
 */
interface RenderCity extends RenderLocation {
    scaleRank: number;
}

/**
 * Describes the render country label contract.
 */
interface RenderCountryLabel extends RenderLocation {
    labelRank: number;
}

/**
 * Describes the screen point contract.
 */
interface ScreenPoint {
    x: number;
    y: number;
}

/**
 * Describes the label bounds contract.
 */
interface LabelBounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/**
 * Describes the label sprite contract.
 */
interface LabelSprite {
    canvas: HTMLCanvasElement;
    baselineOffsetY: number;
}

/**
 * Renders decluttered city and country labels on the overlay canvas.
 */
export class MapLabelLayer {
    private readonly labelContext: CanvasRenderingContext2D;
    private readonly fontFamily: string;
    private readonly labelColor: string;
    private cities: RenderCity[] = [];
    private countryLabels: RenderCountryLabel[] = [];
    private impactAreaLabel: { location: RenderLocation; color: string } | null = null;
    private readonly labelSprites = new Map<string, LabelSprite>();
    private spritePixelRatio = 0;
    private labelsEnabled = true;
    private labelCanvasHasContent = false;
    private lastLabelView?: MapCameraView;

    /**
     * Creates a new map label layer instance.
     * @param onInvalidate - Callback invoked by this operation.
     */
    constructor(
        private readonly labelsCanvas: HTMLCanvasElement,
        styleSource: HTMLElement,
        private readonly onInvalidate: () => void
    ) {
        const context = labelsCanvas.getContext("2d");
        if (!context) {
            throw new Error("Could not create the map label canvas context.");
        }
        this.labelContext = context;

        const style = window.getComputedStyle(styleSource);
        const rootStyle = window.getComputedStyle(document.documentElement);
        this.fontFamily = style.fontFamily || "sans-serif";
        this.labelColor =
            rootStyle.getPropertyValue("--surface-800").trim() || "rgba(255, 255, 255, 0.94)";
    }

    /**
     * Loads the map assets required by this layer.
     */
    loadAssets(cities: readonly MapCity[], countryLabels: readonly MapCountryLabel[]): void {
        this.clearLabelSprites();
        this.cities = cities
            .map((city) => ({
                ...createRenderLocation(city.name, city.latitude, city.longitude),
                scaleRank: city.scaleRank
            }))
            .sort((first, second) => first.scaleRank - second.scaleRank);
        this.countryLabels = countryLabels
            .map((country) => ({
                ...createRenderLocation(
                    country.name.toUpperCase(),
                    country.latitude,
                    country.longitude
                ),
                labelRank: country.labelRank
            }))
            .sort((first, second) => first.labelRank - second.labelRank);

        this.lastLabelView = undefined;
        this.onInvalidate();
    }

    /**
     * Sets labels enabled.
     */
    setLabelsEnabled(enabled: boolean): void {
        if (this.labelsEnabled === enabled) return;
        this.labelsEnabled = enabled;
        if (!enabled) this.clearLabelSprites();
        this.lastLabelView = undefined;
        this.onInvalidate();
    }

    /** Sets the label center to the impact area's current projected position. */
    setImpactAreaLabel(position: SatelliteCoveragePosition | null, color: string): void {
        const globeRadius = position
            ? Math.hypot(
                  position.globePosition.x,
                  position.globePosition.y,
                  position.globePosition.z
              )
            : 0;
        const nextLabel =
            position && Number.isFinite(globeRadius) && globeRadius > 0
                ? {
                      location: {
                          name: "impact area",
                          globeX: position.globePosition.x / globeRadius,
                          globeY: position.globePosition.y / globeRadius,
                          globeZ: position.globePosition.z / globeRadius,
                          longitude: position.longitudeRadians,
                          mercatorY: mercatorY((position.latitudeRadians * 180) / Math.PI)
                      },
                      color
                  }
                : null;
        if (
            this.impactAreaLabel?.location.globeX === nextLabel?.location.globeX &&
            this.impactAreaLabel?.location.globeY === nextLabel?.location.globeY &&
            this.impactAreaLabel?.location.globeZ === nextLabel?.location.globeZ &&
            this.impactAreaLabel?.location.longitude === nextLabel?.location.longitude &&
            this.impactAreaLabel?.location.mercatorY === nextLabel?.location.mercatorY &&
            this.impactAreaLabel?.color === nextLabel?.color
        ) {
            return;
        }

        this.impactAreaLabel = nextLabel;
        this.lastLabelView = undefined;
    }

    /**
     * Draws labels.
     */
    drawLabels(view: MapCameraView): void {
        const context = this.labelContext;
        if (this.spritePixelRatio !== view.pixelRatio) {
            this.clearLabelSprites();
            this.spritePixelRatio = view.pixelRatio;
        }

        if (this.labelsCanvas.width !== view.width || this.labelsCanvas.height !== view.height) {
            this.labelsCanvas.width = view.width;
            this.labelsCanvas.height = view.height;
            this.lastLabelView = undefined;
            this.labelCanvasHasContent = false;
        }

        if (!this.labelsEnabled && !this.impactAreaLabel) {
            if (this.labelCanvasHasContent) {
                context.clearRect(0, 0, view.width, view.height);
                this.labelCanvasHasContent = false;
            }
            return;
        }

        const maximumCountryRank = this.labelsEnabled ? maximumVisibleCountryRank(view.zoom) : -1;
        const maximumCityRank = this.labelsEnabled ? maximumVisibleCityRank(view.zoom) : -1;
        const countryLabelsVisible =
            this.labelsEnabled && this.countryLabels.length > 0 && maximumCountryRank >= 0;
        const cityLabelsVisible = this.labelsEnabled && this.cities.length > 0;
        if (!countryLabelsVisible && !cityLabelsVisible && !this.impactAreaLabel) {
            if (this.labelCanvasHasContent) {
                context.clearRect(0, 0, view.width, view.height);
                this.labelCanvasHasContent = false;
            }
            return;
        }

        if (hasSameLabelView(this.lastLabelView, view)) return;

        context.clearRect(0, 0, view.width, view.height);
        context.textAlign = "center";
        context.fillStyle = this.labelColor;

        const collisionCells = new Map<string, LabelBounds[]>();
        const placedCountryLabels: Array<{
            country: RenderCountryLabel;
            point: ScreenPoint;
            textWidth: number;
        }> = [];
        if (countryLabelsVisible) {
            context.font = `${COUNTRY_LABEL_FONT_SIZE * view.pixelRatio}px ${this.fontFamily}`;
            context.textBaseline = "middle";
            for (const country of this.countryLabels) {
                if (country.labelRank > maximumCountryRank) break;
                const point = this.project(country, view);
                if (!point) continue;

                const textWidth = context.measureText(country.name).width;
                const padding = COUNTRY_LABEL_COLLISION_PADDING * view.pixelRatio;
                const labelHeight = (COUNTRY_LABEL_FONT_SIZE + 2) * view.pixelRatio;
                const bounds: LabelBounds = {
                    left: point.x - textWidth / 2 - padding,
                    top: point.y - labelHeight / 2 - padding,
                    right: point.x + textWidth / 2 + padding,
                    bottom: point.y + labelHeight / 2 + padding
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
                placedCountryLabels.push({ country, point, textWidth });
            }

            for (const { country, point, textWidth } of placedCountryLabels) {
                this.drawLabelSprite(
                    country.name,
                    point.x,
                    point.y,
                    COUNTRY_LABEL_FONT_SIZE,
                    0.5,
                    "middle",
                    textWidth,
                    view.pixelRatio
                );
            }
        }

        const placedCityLabels: Array<{ city: RenderCity; point: ScreenPoint; textWidth: number }> =
            [];
        context.font = `${CITY_LABEL_FONT_SIZE * view.pixelRatio}px ${this.fontFamily}`;
        context.textBaseline = "bottom";
        const padding = view.pixelRatio * CITY_LABEL_COLLISION_PADDING;
        const offsetY = CITY_LABEL_OFFSET_Y * view.pixelRatio;
        const labelHeight = (CITY_LABEL_FONT_SIZE + 2) * view.pixelRatio;
        if (cityLabelsVisible) {
            for (const city of this.cities) {
                if (city.scaleRank > maximumCityRank) break;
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
                placedCityLabels.push({ city, point, textWidth });
            }
        }

        for (const { city, point, textWidth } of placedCityLabels) {
            const labelY = point.y - CITY_LABEL_OFFSET_Y * view.pixelRatio;
            this.drawLabelSprite(
                city.name,
                point.x,
                labelY,
                CITY_LABEL_FONT_SIZE,
                CITY_LABEL_OPACITY,
                "bottom",
                textWidth,
                view.pixelRatio
            );
        }

        let impactAreaLabelDrawn = false;
        if (this.impactAreaLabel) {
            const point = this.project(this.impactAreaLabel.location, view);
            if (point) {
                context.save();
                context.font = `600 ${IMPACT_AREA_LABEL_FONT_SIZE * view.pixelRatio}px ${this.fontFamily}`;
                context.textAlign = "center";
                context.textBaseline = "middle";
                context.fillStyle = this.impactAreaLabel.color;
                context.shadowColor = "rgba(0, 0, 0, 0.9)";
                context.shadowBlur = 2 * view.pixelRatio;
                context.shadowOffsetY = view.pixelRatio;
                context.fillText(
                    "PREDICTED",
                    point.x,
                    point.y - (IMPACT_AREA_LABEL_LINE_SPACING * view.pixelRatio) / 2
                );
                context.fillText(
                    "IMPACT AREA",
                    point.x,
                    point.y + (IMPACT_AREA_LABEL_LINE_SPACING * view.pixelRatio) / 2
                );
                context.restore();
                impactAreaLabelDrawn = true;
            }
        }

        this.labelCanvasHasContent =
            placedCountryLabels.length > 0 || placedCityLabels.length > 0 || impactAreaLabelDrawn;
        this.lastLabelView = view;
    }

    /**
     * Releases resources held by this object.
     */
    destroy(): void {
        this.labelContext.clearRect(0, 0, this.labelsCanvas.width, this.labelsCanvas.height);
        this.clearLabelSprites();
    }

    /**
     * Draws label sprite.
     */
    private drawLabelSprite(
        name: string,
        centerX: number,
        baselineY: number,
        fontSize: number,
        opacity: number,
        textBaseline: CanvasTextBaseline,
        textWidth: number,
        pixelRatio: number
    ): void {
        const key = labelSpriteKey(name, fontSize, opacity, textBaseline, pixelRatio);
        let sprite = this.labelSprites.get(key);
        if (sprite) {
            this.labelSprites.delete(key);
            this.labelSprites.set(key, sprite);
        }
        if (!sprite) {
            if (this.labelSprites.size >= LABEL_SPRITE_CACHE_LIMIT) {
                const oldestKey = this.labelSprites.keys().next().value;
                if (oldestKey !== undefined) {
                    const oldestSprite = this.labelSprites.get(oldestKey);
                    if (oldestSprite) {
                        oldestSprite.canvas.width = 0;
                        oldestSprite.canvas.height = 0;
                    }
                    this.labelSprites.delete(oldestKey);
                }
            }

            const canvas = document.createElement("canvas");
            const context = canvas.getContext("2d");
            if (!context) return;

            const padding = 2 * pixelRatio;
            canvas.width = Math.max(1, Math.ceil(textWidth + padding * 2));
            canvas.height = Math.max(1, Math.ceil(fontSize * pixelRatio + padding * 2));
            const spriteBaselineY =
                textBaseline === "middle" ? canvas.height / 2 : canvas.height - padding;

            context.font = `${fontSize * pixelRatio}px ${this.fontFamily}`;
            context.textAlign = "center";
            context.textBaseline = textBaseline;
            context.fillStyle = this.labelColor;
            context.globalAlpha = opacity;
            context.fillText(name, canvas.width / 2, spriteBaselineY);

            sprite = { canvas, baselineOffsetY: spriteBaselineY };
            this.labelSprites.set(key, sprite);
        }

        this.labelContext.drawImage(
            sprite.canvas,
            centerX - sprite.canvas.width / 2,
            baselineY - sprite.baselineOffsetY
        );
    }

    /**
     * Clears label sprites.
     */
    private clearLabelSprites(): void {
        for (const { canvas } of this.labelSprites.values()) {
            canvas.width = 0;
            canvas.height = 0;
        }
        this.labelSprites.clear();
    }

    /**
     * Projects a geographic coordinate into map space.
     */
    private project(location: RenderLocation, view: MapCameraView): ScreenPoint | null {
        if (view.mode === "globe") {
            const rotation = view.rotation;
            const viewX =
                rotation[0]! * location.globeX +
                rotation[3]! * location.globeY +
                rotation[6]! * location.globeZ;
            const viewY =
                rotation[1]! * location.globeX +
                rotation[4]! * location.globeY +
                rotation[7]! * location.globeZ;
            const viewZ =
                rotation[2]! * location.globeX +
                rotation[5]! * location.globeY +
                rotation[8]! * location.globeZ;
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
            const relativeLongitude = location.longitude + wrapOffset - view.centerLongitude;

            const candidate = {
                x:
                    (relativeLongitude * view.mapScaleX * view.width) / 2 +
                    view.width / 2 +
                    view.centerOffsetX,
                y:
                    view.height / 2 -
                    ((location.mercatorY - view.centerMercatorY) * view.mapScaleY * view.height) /
                        2 -
                    view.centerOffsetY
            };
            if (
                candidate.x < 0 ||
                candidate.x > view.width ||
                candidate.y < 0 ||
                candidate.y > view.height
            ) {
                continue;
            }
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

/**
 * Creates render location.
 */
function createRenderLocation(name: string, latitude: number, longitude: number): RenderLocation {
    const latitudeRadians = (latitude * Math.PI) / 180;
    const longitudeRadians = (longitude * Math.PI) / 180;
    const cosLatitude = Math.cos(latitudeRadians);
    return {
        name,
        globeX: cosLatitude * Math.sin(longitudeRadians),
        globeY: Math.sin(latitudeRadians),
        globeZ: cosLatitude * Math.cos(longitudeRadians),
        longitude: longitudeRadians,
        mercatorY: mercatorY(latitude)
    };
}

/**
 * Checks whether same label view is available.
 * @returns `true` when the condition holds; otherwise, `false`.
 */
function hasSameLabelView(previous: MapCameraView | undefined, view: MapCameraView): boolean {
    if (!previous) return false;
    if (
        previous.mode !== view.mode ||
        previous.zoom !== view.zoom ||
        previous.width !== view.width ||
        previous.height !== view.height ||
        previous.pixelRatio !== view.pixelRatio ||
        previous.centerOffsetX !== view.centerOffsetX ||
        previous.centerOffsetY !== view.centerOffsetY ||
        previous.centerLongitude !== view.centerLongitude ||
        previous.centerLatitude !== view.centerLatitude ||
        previous.mapScaleX !== view.mapScaleX ||
        previous.mapScaleY !== view.mapScaleY ||
        previous.globeScaleX !== view.globeScaleX ||
        previous.globeScaleY !== view.globeScaleY ||
        previous.centerMercatorY !== view.centerMercatorY ||
        previous.wrapOffsets.length !== view.wrapOffsets.length
    ) {
        return false;
    }

    for (let index = 0; index < view.wrapOffsets.length; index += 1) {
        if (previous.wrapOffsets[index] !== view.wrapOffsets[index]) return false;
    }
    return true;
}

/**
 * Builds the cache key for a satellite name label sprite.
 */
function labelSpriteKey(
    name: string,
    fontSize: number,
    opacity: number,
    textBaseline: CanvasTextBaseline,
    pixelRatio: number
): string {
    return `${name}|${fontSize}|${opacity}|${textBaseline}|${pixelRatio}`;
}

/**
 * Returns the highest city label rank visible at the current zoom.
 */
function maximumVisibleCityRank(zoom: number): number {
    if (zoom < CITY_LABEL_ZOOM.first) return -1;
    if (zoom < CITY_LABEL_ZOOM.second) return 0;
    if (zoom < CITY_LABEL_ZOOM.detailed) return 1;
    if (zoom < CITY_LABEL_ZOOM.all) return 3;
    return MAX_CITY_SCALE_RANK;
}

/**
 * Returns the highest country label rank visible at the current zoom.
 */
function maximumVisibleCountryRank(zoom: number): number {
    if (zoom < COUNTRY_LABEL_ZOOM.first) return -1;
    if (zoom < COUNTRY_LABEL_ZOOM.second) return 3;
    if (zoom < COUNTRY_LABEL_ZOOM.detailed) return 4;
    if (zoom < COUNTRY_LABEL_ZOOM.all) return 5;
    return Number.POSITIVE_INFINITY;
}

/**
 * Checks whether collision is available.
 * @returns `true` when the condition holds; otherwise, `false`.
 */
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

/**
 * Adds to collision cells.
 */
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

/**
 * Checks whether two rectangles overlap.
 */
function rectanglesOverlap(first: LabelBounds, second: LabelBounds): boolean {
    return (
        first.left < second.right &&
        first.right > second.left &&
        first.top < second.bottom &&
        first.bottom > second.top
    );
}
