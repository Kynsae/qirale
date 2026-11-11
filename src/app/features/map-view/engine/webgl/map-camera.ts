import type { MapViewMode } from "../../models/map-view-mode";
import { latitudeFromMercatorY, mercatorY, wrapLongitude } from "../geometry/projection";

/** CONSTANTS */
const MERCATOR_LIMIT = Math.PI;
const MIN_GLOBE_ZOOM = 0.05;
const MIN_MAP_ZOOM = 1;
const MAX_GLOBE_ZOOM = 10;
const MAX_MAP_ZOOM = 10;
const ZOOM_SMOOTHING_TIME_MS = 140;
const ZOOM_SETTLE_THRESHOLD = 0.001;
const MIN_ZOOMED_OUT_DRAG_SENSITIVITY = 0.5;
const GLOBE_ZOOM_ROTATION_SENSITIVITY = 0.75;
const GLOBE_ZOOM_POLE_STABILITY = 0.1;
const GLOBE_ORIENTATION_ERROR_TOLERANCE = 1e-6;
const GLOBE_POLE_SETTLE_THRESHOLD = (0.25 * Math.PI) / 180;
const PAN_SENSITIVITY = 0.65;

export interface MapCameraView {
    mode: MapViewMode;
    width: number;
    height: number;
    pixelRatio: number;
    centerOffsetX: number;
    centerOffsetY: number;
    centerOffsetClipX: number;
    centerOffsetClipY: number;
    centerLongitude: number;
    centerLatitude: number;
    centerLatitudeDegrees: number;
    centerMercatorY: number;
    mapScalePixels: number;
    globeRadiusPixels: number;
    mapScaleX: number;
    mapScaleY: number;
    globeScaleX: number;
    globeScaleY: number;
    rotation: Float32Array;
    wrapOffsets: number[];
}

/** Owns projection, camera position, and pointer anchored zoom behavior. */
export class MapCamera {
    /** CAMERA STATE */
    private modeValue: MapViewMode = "globe";
    private centerLongitudeDegrees = 0;
    private centerLatitudeDegrees = 0;
    private zoom = 1;
    private targetZoom: number | null = null;
    private zoomAnchorX?: number;
    private zoomAnchorY?: number;
    private zoomUsesGlobeAnchor = false;
    private zoomLastTime = 0;
    private width = 0;
    private height = 0;
    private pixelRatio = 1;
    private centerOffsetX = 0;
    private centerOffsetY = 0;
    private mapScalePixels = 0;
    private globeRadiusPixels = 0;

    /** BROWSER PREFERENCES */
    private readonly reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    /** DEPENDENCIES */
    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly onInvalidate: () => void
    ) {}

    get mode(): MapViewMode {
        return this.modeValue;
    }

    get isZoomAnimating(): boolean {
        return this.targetZoom !== null;
    }

    resize(
        width: number,
        height: number,
        pixelRatio: number,
        centerOffsetX = 0,
        centerOffsetY = 0
    ): void {
        this.width = width;
        this.height = height;
        this.pixelRatio = pixelRatio;
        this.centerOffsetX = centerOffsetX;
        this.centerOffsetY = centerOffsetY;
        this.zoom = clamp(this.zoom, this.minimumZoom(), this.maximumZoom());
        if (this.targetZoom !== null) {
            this.targetZoom = clamp(this.targetZoom, this.minimumZoom(), this.maximumZoom());
        }
        this.updateScales();
        if (this.modeValue === "mercator") this.constrainMercatorCenter();
        this.onInvalidate();
    }

    setMode(mode: MapViewMode): void {
        if (this.modeValue === mode) return;
        this.targetZoom = null;
        this.zoomLastTime = 0;
        this.modeValue = mode;
        this.zoom = clamp(this.zoom, this.minimumZoom(), this.maximumZoom());
        this.updateScales();
        if (mode === "mercator") this.constrainMercatorCenter();
        this.onInvalidate();
    }

    pan(deltaX: number, deltaY: number): void {
        const bounds = this.canvas.getBoundingClientRect();
        const pixelRatioX = this.width / Math.max(bounds.width, 1);
        const pixelRatioY = this.height / Math.max(bounds.height, 1);
        const pixelDeltaX = deltaX * pixelRatioX * PAN_SENSITIVITY;
        const pixelDeltaY = deltaY * pixelRatioY * PAN_SENSITIVITY;

        if (this.modeValue === "globe") {
            const zoomedOutDragScale = Math.min(1, this.zoom * globeMovementSensitivity(this.zoom));
            this.centerLongitudeDegrees = wrapLongitude(
                this.centerLongitudeDegrees -
                    ((pixelDeltaX * 90) / this.globeRadiusPixels) * zoomedOutDragScale
            );
            this.centerLatitudeDegrees = clamp(
                this.centerLatitudeDegrees +
                    ((pixelDeltaY * 90) / this.globeRadiusPixels) * zoomedOutDragScale,
                -85,
                85
            );
        } else {
            const longitudeDelta = (pixelDeltaX / this.mapScalePixels) * (180 / Math.PI);
            const mercatorDelta = pixelDeltaY / this.mapScalePixels;
            const centerY = this.clampMercatorCenterY(
                mercatorY(this.centerLatitudeDegrees) + mercatorDelta
            );
            this.centerLongitudeDegrees = wrapLongitude(
                this.centerLongitudeDegrees - longitudeDelta
            );
            this.centerLatitudeDegrees = latitudeFromMercatorY(centerY);
        }
        this.onInvalidate();
    }

    zoomBy(factor: number, clientX?: number, clientY?: number): void {
        const currentTarget = this.targetZoom ?? this.zoom;
        const nextZoom = clamp(currentTarget * factor, this.minimumZoom(), this.maximumZoom());
        if (nextZoom === currentTarget) return;

        this.zoomAnchorX = clientX;
        this.zoomAnchorY = clientY;
        this.zoomUsesGlobeAnchor =
            this.modeValue === "globe" &&
            clientX !== undefined &&
            clientY !== undefined &&
            this.isPointerOverGlobe(clientX, clientY);

        if (this.reducedMotionQuery.matches) {
            this.targetZoom = null;
            this.zoomLastTime = 0;
            this.applyZoom(nextZoom, clientX, clientY);
            this.onInvalidate();
            return;
        }

        this.targetZoom = nextZoom;
        this.zoomLastTime = 0;
        this.onInvalidate();
    }

    advanceZoom(time: number): void {
        const targetZoom = this.targetZoom;
        if (targetZoom === null) return;

        const elapsed =
            this.zoomLastTime === 0 ? 16.67 : Math.max(0, Math.min(64, time - this.zoomLastTime));
        this.zoomLastTime = time;
        const progress = 1 - Math.exp(-elapsed / ZOOM_SMOOTHING_TIME_MS);
        const currentLogZoom = Math.log(this.zoom);
        const targetLogZoom = Math.log(targetZoom);
        const nextZoom = Math.exp(currentLogZoom + (targetLogZoom - currentLogZoom) * progress);

        if (Math.abs(targetLogZoom - Math.log(nextZoom)) <= ZOOM_SETTLE_THRESHOLD) {
            this.targetZoom = null;
            this.zoomLastTime = 0;
            this.applyZoom(targetZoom, this.zoomAnchorX, this.zoomAnchorY);
            return;
        }

        this.applyZoom(nextZoom, this.zoomAnchorX, this.zoomAnchorY);
    }

    snapshot(): MapCameraView {
        const centerLongitude = (this.centerLongitudeDegrees * Math.PI) / 180;
        const centerLatitude = (this.centerLatitudeDegrees * Math.PI) / 180;
        return {
            mode: this.modeValue,
            width: this.width,
            height: this.height,
            pixelRatio: this.pixelRatio,
            centerOffsetX: this.centerOffsetX,
            centerOffsetY: this.centerOffsetY,
            centerOffsetClipX: (2 * this.centerOffsetX) / this.width,
            centerOffsetClipY: (2 * this.centerOffsetY) / this.height,
            centerLongitude,
            centerLatitude,
            centerLatitudeDegrees: this.centerLatitudeDegrees,
            centerMercatorY: mercatorY(this.centerLatitudeDegrees),
            mapScalePixels: this.mapScalePixels,
            globeRadiusPixels: this.globeRadiusPixels,
            mapScaleX: (2 * this.mapScalePixels) / this.width,
            mapScaleY: (2 * this.mapScalePixels) / this.height,
            globeScaleX: (2 * this.globeRadiusPixels) / this.width,
            globeScaleY: (2 * this.globeRadiusPixels) / this.height,
            rotation: createGlobeRotation(centerLongitude, centerLatitude),
            wrapOffsets:
                this.modeValue === "globe" ? [] : this.visibleMercatorWrapOffsets(centerLongitude)
        };
    }

    private minimumZoom(): number {
        return this.modeValue === "globe" ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM;
    }

    private maximumZoom(): number {
        return this.modeValue === "globe" ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM;
    }

    private applyZoom(nextZoom: number, clientX?: number, clientY?: number): void {
        if (nextZoom === this.zoom) return;
        const oldMapScale = this.mapScalePixels;
        const oldGlobeRadius = this.globeRadiusPixels;
        this.zoom = nextZoom;
        this.updateScales();

        const bounds = this.canvas.getBoundingClientRect();
        const pixelRatioX = this.width / Math.max(bounds.width, 1);
        const pixelRatioY = this.height / Math.max(bounds.height, 1);
        const boundsCenterX = bounds.left + bounds.width / 2;
        const boundsCenterY = bounds.top + bounds.height / 2;
        const focusX =
            ((clientX ?? boundsCenterX + this.centerOffsetX / pixelRatioX) - boundsCenterX) *
                pixelRatioX -
            this.centerOffsetX;
        const focusY =
            (boundsCenterY - (clientY ?? boundsCenterY - this.centerOffsetY / pixelRatioY)) *
                pixelRatioY -
            this.centerOffsetY;

        if (this.modeValue === "mercator") {
            const focusLongitude =
                (this.centerLongitudeDegrees * Math.PI) / 180 + focusX / oldMapScale;
            const focusMercatorY = mercatorY(this.centerLatitudeDegrees) + focusY / oldMapScale;
            this.centerLongitudeDegrees = wrapLongitude(
                ((focusLongitude - focusX / this.mapScalePixels) * 180) / Math.PI
            );
            const centerY = this.clampMercatorCenterY(
                focusMercatorY - focusY / this.mapScalePixels
            );
            this.centerLatitudeDegrees = latitudeFromMercatorY(centerY);
        } else if (this.zoomUsesGlobeAnchor) {
            const oldFocusX = focusX / oldGlobeRadius;
            const oldFocusY = focusY / oldGlobeRadius;
            const surfacePoint = inverseRotateGlobePoint(
                projectGlobeZoomAnchor(oldFocusX, oldFocusY),
                (this.centerLongitudeDegrees * Math.PI) / 180,
                (this.centerLatitudeDegrees * Math.PI) / 180
            );
            const targetPoint = projectGlobeZoomAnchor(
                focusX / this.globeRadiusPixels,
                focusY / this.globeRadiusPixels
            );
            const currentLongitude = (this.centerLongitudeDegrees * Math.PI) / 180;
            const currentLatitude = (this.centerLatitudeDegrees * Math.PI) / 180;
            const orientation = findGlobeOrientationForPoint(
                surfacePoint,
                targetPoint,
                currentLongitude,
                currentLatitude
            );
            const movementSensitivity =
                globeMovementSensitivity(this.zoom) * GLOBE_ZOOM_ROTATION_SENSITIVITY;
            this.centerLongitudeDegrees = wrapLongitude(
                ((currentLongitude +
                    normalizeRadians(orientation.longitude - currentLongitude) *
                        movementSensitivity) *
                    180) /
                    Math.PI
            );
            const nextLatitude =
                currentLatitude + (orientation.latitude - currentLatitude) * movementSensitivity;
            const latitudeLimit = (85 * Math.PI) / 180;
            const orientationIsAtPole =
                Math.abs(Math.abs(orientation.latitude) - latitudeLimit) <= 1e-8;
            const settledLatitude =
                orientationIsAtPole &&
                Math.abs(orientation.latitude - nextLatitude) < GLOBE_POLE_SETTLE_THRESHOLD
                    ? orientation.latitude
                    : nextLatitude;
            this.centerLatitudeDegrees = clamp((settledLatitude * 180) / Math.PI, -85, 85);
        }
    }

    private isPointerOverGlobe(clientX: number, clientY: number): boolean {
        const bounds = this.canvas.getBoundingClientRect();
        const pixelRatioX = this.width / Math.max(bounds.width, 1);
        const pixelRatioY = this.height / Math.max(bounds.height, 1);
        const offsetX =
            (clientX - (bounds.left + bounds.width / 2)) * pixelRatioX - this.centerOffsetX;
        const offsetY =
            (bounds.top + bounds.height / 2 - clientY) * pixelRatioY - this.centerOffsetY;
        return offsetX ** 2 + offsetY ** 2 <= this.globeRadiusPixels ** 2;
    }

    private updateScales(): void {
        const size = Math.min(this.width, this.height);
        this.mapScalePixels = (this.width / (2 * Math.PI)) * this.zoom;
        this.globeRadiusPixels = size * 0.43 * this.zoom;
    }

    private constrainMercatorCenter(): void {
        this.centerLatitudeDegrees = latitudeFromMercatorY(
            this.clampMercatorCenterY(mercatorY(this.centerLatitudeDegrees))
        );
    }

    private clampMercatorCenterY(centerY: number): number {
        const visibleHalfHeight =
            (this.height / 2 + Math.abs(this.centerOffsetY)) / this.mapScalePixels;
        const maxCenterY = Math.max(0, MERCATOR_LIMIT - visibleHalfHeight);
        return clamp(centerY, -maxCenterY, maxCenterY);
    }

    private visibleMercatorWrapOffsets(centerLongitude: number): number[] {
        const visibleHalfWidth =
            (this.width / 2 + Math.abs(this.centerOffsetX)) / this.mapScalePixels;
        const firstWrap =
            Math.floor((centerLongitude - visibleHalfWidth - Math.PI) / (2 * Math.PI)) + 1;
        const lastWrap =
            Math.ceil((centerLongitude + visibleHalfWidth + Math.PI) / (2 * Math.PI)) - 1;
        const offsets: number[] = [];
        for (let wrap = firstWrap; wrap <= lastWrap; wrap += 1) offsets.push(wrap * 2 * Math.PI);
        return offsets;
    }
}

export interface GlobePoint {
    x: number;
    y: number;
    z: number;
}

export function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function globeMovementSensitivity(zoom: number): number {
    return Math.min(
        1,
        MIN_ZOOMED_OUT_DRAG_SENSITIVITY + (1 - MIN_ZOOMED_OUT_DRAG_SENSITIVITY) * zoom
    );
}

export function rotateGlobePoint(
    point: GlobePoint,
    longitude: number,
    latitude: number
): GlobePoint {
    const sinLongitude = Math.sin(longitude);
    const cosLongitude = Math.cos(longitude);
    const sinLatitude = Math.sin(latitude);
    const cosLatitude = Math.cos(latitude);
    const rotatedZ = sinLongitude * point.x + cosLongitude * point.z;
    return {
        x: cosLongitude * point.x - sinLongitude * point.z,
        y: cosLatitude * point.y - sinLatitude * rotatedZ,
        z: sinLatitude * point.y + cosLatitude * rotatedZ
    };
}

function projectGlobeZoomAnchor(x: number, y: number): GlobePoint {
    const radiusSquared = x ** 2 + y ** 2;
    if (radiusSquared <= 0.5) return { x, y, z: Math.sqrt(1 - radiusSquared) };
    const radius = Math.sqrt(radiusSquared);
    const z = 0.5 / radius;
    const length = Math.hypot(radius, z);
    return { x: x / length, y: y / length, z: z / length };
}

function inverseRotateGlobePoint(
    point: GlobePoint,
    longitude: number,
    latitude: number
): GlobePoint {
    const sinLongitude = Math.sin(longitude);
    const cosLongitude = Math.cos(longitude);
    const sinLatitude = Math.sin(latitude);
    const cosLatitude = Math.cos(latitude);
    const unpitchedY = cosLatitude * point.y + sinLatitude * point.z;
    const unpitchedZ = -sinLatitude * point.y + cosLatitude * point.z;
    return {
        x: cosLongitude * point.x + sinLongitude * unpitchedZ,
        y: unpitchedY,
        z: -sinLongitude * point.x + cosLongitude * unpitchedZ
    };
}

function findGlobeOrientationForPoint(
    surfacePoint: GlobePoint,
    targetPoint: GlobePoint,
    currentLongitude: number,
    currentLatitude: number
): { longitude: number; latitude: number } {
    const horizontalLength = Math.hypot(surfacePoint.x, surfacePoint.z);
    const longitudeRatio =
        horizontalLength < 1e-8 ? 0 : clamp(targetPoint.x / horizontalLength, -1, 1);
    const longitudeOffset = Math.acos(clamp(longitudeRatio, -1, 1));
    const pointLongitude = Math.atan2(surfacePoint.z, surfacePoint.x);
    const longitudeStability = smoothstep(horizontalLength / GLOBE_ZOOM_POLE_STABILITY);
    const latitudeLimit = (85 * Math.PI) / 180;
    let best: { longitude: number; latitude: number; error: number; movement: number } | undefined;

    for (const candidate of [longitudeOffset - pointLongitude, -longitudeOffset - pointLongitude]) {
        const solvedLongitude = nearestEquivalentAngle(candidate, currentLongitude);
        const longitude =
            currentLongitude +
            normalizeRadians(solvedLongitude - currentLongitude) * longitudeStability;
        const rotatedZ =
            Math.sin(longitude) * surfacePoint.x + Math.cos(longitude) * surfacePoint.z;
        const latitude = clamp(
            nearestEquivalentAngle(
                Math.atan2(targetPoint.z, targetPoint.y) - Math.atan2(rotatedZ, surfacePoint.y),
                currentLatitude
            ),
            -latitudeLimit,
            latitudeLimit
        );
        const projected = rotateGlobePoint(surfacePoint, longitude, latitude);
        const error = Math.hypot(
            projected.x - targetPoint.x,
            projected.y - targetPoint.y,
            projected.z - targetPoint.z
        );
        const movement = Math.hypot(
            normalizeRadians(longitude - currentLongitude),
            normalizeRadians(latitude - currentLatitude)
        );
        if (
            !best ||
            error < best.error - GLOBE_ORIENTATION_ERROR_TOLERANCE ||
            (Math.abs(error - best.error) <= GLOBE_ORIENTATION_ERROR_TOLERANCE &&
                movement < best.movement)
        ) {
            best = { longitude, latitude, error, movement };
        }
    }

    const result = best ?? { longitude: currentLongitude, latitude: currentLatitude };
    return { longitude: result.longitude, latitude: result.latitude };
}

function smoothstep(value: number): number {
    const clampedValue = clamp(value, 0, 1);
    return clampedValue * clampedValue * (3 - 2 * clampedValue);
}

function nearestEquivalentAngle(angle: number, reference: number): number {
    return reference + normalizeRadians(angle - reference);
}

function normalizeRadians(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function createGlobeRotation(longitude: number, latitude: number): Float32Array {
    const sinLongitude = Math.sin(longitude);
    const cosLongitude = Math.cos(longitude);
    const sinLatitude = Math.sin(latitude);
    const cosLatitude = Math.cos(latitude);
    return new Float32Array([
        cosLongitude,
        -sinLatitude * sinLongitude,
        cosLatitude * sinLongitude,
        0,
        cosLatitude,
        sinLatitude,
        -sinLongitude,
        -sinLatitude * cosLongitude,
        cosLatitude * cosLongitude
    ]);
}
