import type { MapViewMode } from "../../models/map-view-mode";
import { latitudeFromMercatorY, mercatorY, wrapLongitude } from "../geometry/projection";

/**
 * CONSTANTS
 */
const MERCATOR_LIMIT = Math.PI;
const MIN_GLOBE_ZOOM = 0.02;
const MIN_MAP_ZOOM = 1.0;
const MAX_GLOBE_ZOOM = 10;
const MAX_MAP_ZOOM = 10;
const ZOOM_SMOOTHING_TIME_MS = 140;
const ZOOM_SETTLE_THRESHOLD = 0.001;
const CAMERA_ANIMATION_DURATION_MS = 1300;
const MIN_ZOOMED_OUT_DRAG_SENSITIVITY = 0.5;
const GLOBE_ZOOM_ROTATION_SENSITIVITY = 0.75;
const GLOBE_ZOOM_POLE_STABILITY = 0.1;
const GLOBE_ORIENTATION_ERROR_TOLERANCE = 1e-6;
const GLOBE_POLE_SETTLE_THRESHOLD = (0.25 * Math.PI) / 180;
const PAN_SENSITIVITY = 0.65;

/**
 * Describes the map camera view contract.
 */
export interface MapCameraView {
    mode: MapViewMode;
    zoom: number;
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

/**
 * Owns projection, camera position, and pointer anchored zoom behavior.
 */
export class MapCamera {
    /**
     * CAMERA STATE
     */
    private modeValue: MapViewMode = "globe";
    private centerLongitudeDegrees = 0;
    private centerLatitudeDegrees = 0;
    private zoom = 1;
    private targetZoom: number | null = null;
    private zoomStartValue = 1;
    private zoomAnimationStartedAt: number | null = null;
    private zoomAnimationDurationMs: number | null = null;
    private zoomAnchorX?: number;
    private zoomAnchorY?: number;
    private zoomUsesGlobeAnchor = false;
    private zoomLastTime = 0;
    private targetCenterLongitude: number | null = null;
    private targetCenterLatitude: number | null = null;
    private centerStartLongitude = 0;
    private centerStartLatitude = 0;
    private centerAnimationStartedAt: number | null = null;
    private followTarget: CenterTarget | null = null;
    private width = 0;
    private height = 0;
    private pixelRatio = 1;
    private centerOffsetX = 0;
    private centerOffsetY = 0;
    private mapScalePixels = 0;
    private globeRadiusPixels = 0;
    private cachedSnapshot: MapCameraView | null = null;

    /**
     * BROWSER PREFERENCES
     */
    private readonly reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    /**
     * DEPENDENCIES
     */
    /**
     * Creates a new map camera instance.
     * @param onInvalidate - Callback invoked by this operation.
     */
    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly onInvalidate: () => void
    ) {}

    /**
     * Returns the current map camera mode.
     */
    get mode(): MapViewMode {
        return this.modeValue;
    }

    /**
     * Checks whether the camera is animating its zoom level.
     * @returns `true` when the condition holds; otherwise, `false`.
     */
    get isZoomAnimating(): boolean {
        return this.targetZoom !== null;
    }

    /**
     * Checks whether the camera is animating toward a new center.
     * @returns `true` when the condition holds; otherwise, `false`.
     */
    get isCenterAnimating(): boolean {
        return this.targetCenterLongitude !== null && this.targetCenterLatitude !== null;
    }

    /**
     * Resizes the current view.
     * @param width - Width used by this operation.
     * @param height - Height used by this operation.
     */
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

    /**
     * Changes the active map projection mode.
     */
    setMode(mode: MapViewMode): void {
        if (this.modeValue === mode) return;
        this.targetZoom = null;
        this.zoomAnimationStartedAt = null;
        this.zoomAnimationDurationMs = null;
        this.zoomLastTime = 0;
        this.modeValue = mode;
        this.zoom = clamp(this.zoom, this.minimumZoom(), this.maximumZoom());
        this.updateScales();
        if (mode === "mercator") this.constrainMercatorCenter();
        this.onInvalidate();
    }

    /**
     * Centers the camera on the requested location.
     */
    centerOnLocation(longitude: number, latitude: number, globePosition?: GlobePoint): void {
        this.startCenterAnimation(this.resolveCenterTarget(longitude, latitude, globePosition));
        this.onInvalidate();
    }

    /**
     * Smoothly centers on a location, then keeps the camera centered on its latest position.
     */
    startFollowingLocation(longitude: number, latitude: number, globePosition?: GlobePoint): void {
        this.followTarget = this.resolveCenterTarget(longitude, latitude, globePosition);
        this.centerOnLocation(longitude, latitude, globePosition);
    }

    /**
     * Updates the moving target without restarting the initial centering animation.
     */
    updateFollowLocation(longitude: number, latitude: number, globePosition?: GlobePoint): void {
        if (!this.followTarget) return;

        const referenceLongitude = (this.centerLongitudeDegrees * Math.PI) / 180;
        this.followTarget = this.resolveCenterTarget(
            longitude,
            latitude,
            globePosition,
            referenceLongitude
        );

        if (this.isCenterAnimating) {
            this.targetCenterLongitude = nearestEquivalentAngle(
                this.followTarget.longitude,
                this.centerStartLongitude
            );
            this.targetCenterLatitude = this.followTarget.latitude;
        }
    }

    /**
     * Stops following location.
     */
    stopFollowingLocation(): void {
        this.followTarget = null;
        this.cancelCenterAnimation();
    }

    /**
     * Updates center target.
     */
    updateCenterTarget(longitude: number, latitude: number, globePosition?: GlobePoint): void {
        if (!this.isCenterAnimating) return;
        const target = this.resolveCenterTarget(
            longitude,
            latitude,
            globePosition,
            this.centerStartLongitude
        );
        this.targetCenterLongitude = nearestEquivalentAngle(
            target.longitude,
            this.centerStartLongitude
        );
        this.targetCenterLatitude = target.latitude;
    }

    /**
     * Advances center.
     * @param time - Time used by this operation.
     */
    advanceCenter(time: number): void {
        const targetLongitude = this.targetCenterLongitude;
        const targetLatitude = this.targetCenterLatitude;
        if (targetLongitude === null || targetLatitude === null) return;

        this.centerAnimationStartedAt ??= time;
        const progress = clamp(
            (time - this.centerAnimationStartedAt) / CAMERA_ANIMATION_DURATION_MS,
            0,
            1
        );
        const easedProgress = easeInOutQuintic(progress);
        const longitude =
            this.centerStartLongitude +
            normalizeRadians(targetLongitude - this.centerStartLongitude) * easedProgress;
        const latitude =
            this.centerStartLatitude + (targetLatitude - this.centerStartLatitude) * easedProgress;

        this.centerLongitudeDegrees = wrapLongitude((longitude * 180) / Math.PI);
        this.centerLatitudeDegrees = latitude;
        if (this.modeValue === "mercator") this.constrainMercatorCenter();

        if (progress === 1) {
            this.centerLongitudeDegrees = wrapLongitude((targetLongitude * 180) / Math.PI);
            this.centerLatitudeDegrees = targetLatitude;
            if (this.modeValue === "mercator") this.constrainMercatorCenter();
            this.cancelCenterAnimation();
        }
    }

    /**
     * Moves the camera center to the latest followed satellite position.
     */
    advanceFollow(): void {
        const target = this.followTarget;
        if (!target || this.isCenterAnimating) return;

        this.centerLongitudeDegrees = wrapLongitude((target.longitude * 180) / Math.PI);
        this.centerLatitudeDegrees = target.latitude;
        if (this.modeValue === "mercator") this.constrainMercatorCenter();
    }

    /**
     * Moves the camera center by the supplied screen-space distance.
     */
    pan(deltaX: number, deltaY: number): void {
        this.cancelCenterAnimation();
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

    /**
     * Changes the zoom for by.
     */
    zoomBy(factor: number, clientX?: number, clientY?: number): void {
        const currentTarget = this.targetZoom ?? this.zoom;
        this.startZoomAnimation(currentTarget * factor, clientX, clientY, null);
    }

    /**
     * Changes the zoom for to.
     */
    zoomTo(zoom: number, clientX?: number, clientY?: number): void {
        this.startZoomAnimation(zoom, clientX, clientY, CAMERA_ANIMATION_DURATION_MS);
    }

    /**
     * Starts zoom animation.
     */
    private startZoomAnimation(
        zoom: number,
        clientX: number | undefined,
        clientY: number | undefined,
        durationMs: number | null
    ): void {
        const currentTarget = this.targetZoom ?? this.zoom;
        const nextZoom = clamp(zoom, this.minimumZoom(), this.maximumZoom());
        if (nextZoom === currentTarget) return;

        this.zoomAnchorX = clientX;
        this.zoomAnchorY = clientY;
        this.zoomUsesGlobeAnchor =
            this.modeValue === "globe" &&
            clientX !== undefined &&
            clientY !== undefined &&
            this.isPointerOverGlobe(clientX, clientY);

        if (this.reducedMotionQuery.matches) {
            this.clearZoomAnimation();
            this.applyZoom(nextZoom, clientX, clientY);
            this.onInvalidate();
            return;
        }

        this.targetZoom = nextZoom;
        this.zoomStartValue = this.zoom;
        this.zoomAnimationStartedAt = null;
        this.zoomAnimationDurationMs = durationMs;
        this.zoomLastTime = 0;
        this.onInvalidate();
    }

    /**
     * Advances zoom.
     * @param time - Time used by this operation.
     */
    advanceZoom(time: number): void {
        const targetZoom = this.targetZoom;
        if (targetZoom === null) return;

        const targetLogZoom = Math.log(targetZoom);

        if (this.zoomAnimationDurationMs !== null) {
            this.zoomAnimationStartedAt ??= time;
            const progress = clamp(
                (time - this.zoomAnimationStartedAt) / this.zoomAnimationDurationMs,
                0,
                1
            );
            const easedProgress = easeInOutQuintic(progress);
            const startLogZoom = Math.log(this.zoomStartValue);
            const nextZoom = Math.exp(
                startLogZoom + (targetLogZoom - startLogZoom) * easedProgress
            );

            if (progress === 1) {
                this.clearZoomAnimation();
                this.applyZoom(targetZoom, this.zoomAnchorX, this.zoomAnchorY);
                return;
            }

            this.applyZoom(nextZoom, this.zoomAnchorX, this.zoomAnchorY);
            return;
        }

        const elapsed =
            this.zoomLastTime === 0 ? 16.67 : Math.max(0, Math.min(64, time - this.zoomLastTime));
        this.zoomLastTime = time;
        const progress = 1 - Math.exp(-elapsed / ZOOM_SMOOTHING_TIME_MS);
        const currentLogZoom = Math.log(this.zoom);
        const nextZoom = Math.exp(currentLogZoom + (targetLogZoom - currentLogZoom) * progress);

        if (Math.abs(targetLogZoom - Math.log(nextZoom)) <= ZOOM_SETTLE_THRESHOLD) {
            this.clearZoomAnimation();
            this.applyZoom(targetZoom, this.zoomAnchorX, this.zoomAnchorY);
            return;
        }

        this.applyZoom(nextZoom, this.zoomAnchorX, this.zoomAnchorY);
    }

    /**
     * Clears zoom animation.
     */
    private clearZoomAnimation(): void {
        this.targetZoom = null;
        this.zoomAnimationStartedAt = null;
        this.zoomAnimationDurationMs = null;
        this.zoomLastTime = 0;
    }

    /**
     * Returns the current camera state.
     */
    snapshot(): MapCameraView {
        const centerLongitude = (this.centerLongitudeDegrees * Math.PI) / 180;
        const centerLatitude = (this.centerLatitudeDegrees * Math.PI) / 180;
        const cached = this.cachedSnapshot;
        if (
            cached &&
            cached.mode === this.modeValue &&
            cached.zoom === this.zoom &&
            cached.width === this.width &&
            cached.height === this.height &&
            cached.pixelRatio === this.pixelRatio &&
            cached.centerOffsetX === this.centerOffsetX &&
            cached.centerOffsetY === this.centerOffsetY &&
            cached.centerLongitude === centerLongitude &&
            cached.centerLatitudeDegrees === this.centerLatitudeDegrees &&
            cached.mapScalePixels === this.mapScalePixels &&
            cached.globeRadiusPixels === this.globeRadiusPixels
        ) {
            return cached;
        }

        const snapshot: MapCameraView = {
            mode: this.modeValue,
            zoom: this.zoom,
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
        this.cachedSnapshot = snapshot;
        return snapshot;
    }

    /**
     * Returns the minimum permitted zoom level.
     */
    private minimumZoom(): number {
        return this.modeValue === "globe" ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM;
    }

    /**
     * Starts center animation.
     */
    private startCenterAnimation(target: CenterTarget): void {
        this.centerStartLongitude = (this.centerLongitudeDegrees * Math.PI) / 180;
        this.centerStartLatitude = this.centerLatitudeDegrees;
        const targetLongitude = nearestEquivalentAngle(target.longitude, this.centerStartLongitude);
        const targetLatitude = target.latitude;
        this.targetCenterLongitude = targetLongitude;
        this.targetCenterLatitude = targetLatitude;
        this.centerAnimationStartedAt = null;

        if (this.reducedMotionQuery.matches) {
            this.centerLongitudeDegrees = wrapLongitude((targetLongitude * 180) / Math.PI);
            this.centerLatitudeDegrees = targetLatitude;
            if (this.modeValue === "mercator") this.constrainMercatorCenter();
            this.cancelCenterAnimation();
        }
    }

    /**
     * Returns the camera center target for the current view mode.
     */
    private resolveCenterTarget(
        longitude: number,
        latitude: number,
        globePosition?: GlobePoint,
        referenceLongitude = (this.centerLongitudeDegrees * Math.PI) / 180
    ): CenterTarget {
        if (this.modeValue === "globe") {
            const latitudeRadians = (latitude * Math.PI) / 180;
            const point = globePosition ?? {
                x: Math.cos(latitudeRadians) * Math.sin(longitude),
                y: Math.sin(latitudeRadians),
                z: Math.cos(latitudeRadians) * Math.cos(longitude)
            };
            const length = Math.hypot(point.x, point.y, point.z);
            const normalizedPoint =
                Number.isFinite(length) && length > 1e-8
                    ? { x: point.x / length, y: point.y / length, z: point.z / length }
                    : {
                          x: Math.cos(latitudeRadians) * Math.sin(longitude),
                          y: Math.sin(latitudeRadians),
                          z: Math.cos(latitudeRadians) * Math.cos(longitude)
                      };
            const horizontalLength = Math.hypot(normalizedPoint.x, normalizedPoint.z);
            return {
                longitude:
                    horizontalLength < 1e-8
                        ? referenceLongitude
                        : nearestEquivalentAngle(
                              Math.atan2(normalizedPoint.x, normalizedPoint.z),
                              referenceLongitude
                          ),
                latitude: (Math.atan2(normalizedPoint.y, horizontalLength) * 180) / Math.PI
            };
        }

        const wrappedLongitude = (wrapLongitude((longitude * 180) / Math.PI) * Math.PI) / 180;
        const latitudeY = this.clampMercatorCenterY(mercatorY(clamp(latitude, -85, 85)));
        return {
            longitude: nearestEquivalentAngle(wrappedLongitude, referenceLongitude),
            latitude: latitudeFromMercatorY(latitudeY)
        };
    }

    /**
     * Checks whether cel center animation is possible.
     */
    private cancelCenterAnimation(): void {
        this.targetCenterLongitude = null;
        this.targetCenterLatitude = null;
        this.centerAnimationStartedAt = null;
    }

    /**
     * Returns the maximum permitted zoom level.
     */
    private maximumZoom(): number {
        return this.modeValue === "globe" ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM;
    }

    /**
     * Applies zoom.
     */
    private applyZoom(nextZoom: number, clientX?: number, clientY?: number): void {
        if (nextZoom === this.zoom) return;
        const previousCenterLongitudeDegrees = this.centerLongitudeDegrees;
        const previousCenterLatitudeDegrees = this.centerLatitudeDegrees;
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

        if (this.isCenterAnimating) {
            const longitudeDelta = normalizeRadians(
                ((this.centerLongitudeDegrees - previousCenterLongitudeDegrees) * Math.PI) / 180
            );
            const latitudeDelta = this.centerLatitudeDegrees - previousCenterLatitudeDegrees;
            this.centerStartLongitude += longitudeDelta;
            this.centerStartLatitude += latitudeDelta;
            if (this.targetCenterLongitude !== null) {
                this.targetCenterLongitude += longitudeDelta;
            }
            if (this.targetCenterLatitude !== null) {
                this.targetCenterLatitude += latitudeDelta;
            }
        }
    }

    /**
     * Checks whether the pointer is over the visible globe.
     */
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

    /**
     * Updates scales.
     */
    private updateScales(): void {
        const size = Math.min(this.width, this.height);
        this.mapScalePixels = (this.width / (2 * Math.PI)) * this.zoom;
        this.globeRadiusPixels = size * 0.43 * this.zoom;
    }

    /**
     * Keeps the Mercator camera center within the valid map bounds.
     */
    private constrainMercatorCenter(): void {
        this.centerLatitudeDegrees = latitudeFromMercatorY(
            this.clampMercatorCenterY(mercatorY(this.centerLatitudeDegrees))
        );
    }

    /**
     * Clamps the Mercator center y coordinate to the valid map bounds.
     */
    private clampMercatorCenterY(centerY: number): number {
        const visibleHalfHeight =
            (this.height / 2 + Math.abs(this.centerOffsetY)) / this.mapScalePixels;
        const maxCenterY = Math.max(0, MERCATOR_LIMIT - visibleHalfHeight);
        return clamp(centerY, -maxCenterY, maxCenterY);
    }

    /**
     * Returns the map wrap offsets visible in the current viewport.
     */
    private visibleMercatorWrapOffsets(centerLongitude: number): number[] {
        const minVisibleRelativeLongitude =
            (-this.width / 2 - this.centerOffsetX) / this.mapScalePixels;
        const maxVisibleRelativeLongitude =
            (this.width / 2 - this.centerOffsetX) / this.mapScalePixels;
        const firstWrap = Math.ceil(
            (centerLongitude + minVisibleRelativeLongitude - Math.PI) / (2 * Math.PI)
        );
        const lastWrap = Math.floor(
            (centerLongitude + maxVisibleRelativeLongitude + Math.PI) / (2 * Math.PI)
        );
        const offsets: number[] = [];
        for (let wrap = firstWrap; wrap <= lastWrap; wrap += 1) offsets.push(wrap * 2 * Math.PI);
        return offsets;
    }
}

/**
 * Describes the center target contract.
 */
interface CenterTarget {
    longitude: number;
    latitude: number;
}

/**
 * Describes the globe point contract.
 */
export interface GlobePoint {
    x: number;
    y: number;
    z: number;
}

/**
 * Clamps a value between its minimum and maximum bounds.
 * @param value - Value to use for this operation.
 */
export function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/**
 * Returns the camera movement sensitivity for globe view.
 */
function globeMovementSensitivity(zoom: number): number {
    return Math.min(
        1,
        MIN_ZOOMED_OUT_DRAG_SENSITIVITY + (1 - MIN_ZOOMED_OUT_DRAG_SENSITIVITY) * zoom
    );
}

/**
 * Rotates globe point.
 */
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

/**
 * Projects globe zoom anchor.
 */
function projectGlobeZoomAnchor(x: number, y: number): GlobePoint {
    const radiusSquared = x ** 2 + y ** 2;
    if (radiusSquared <= 0.5) return { x, y, z: Math.sqrt(1 - radiusSquared) };
    const radius = Math.sqrt(radiusSquared);
    const z = 0.5 / radius;
    const length = Math.hypot(radius, z);
    return { x: x / length, y: y / length, z: z / length };
}

/**
 * Applies the inverse camera rotation to a globe point.
 */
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

/**
 * Finds globe orientation for point.
 */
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

/**
 * Applies smoothstep interpolation to a normalized value.
 * @param value - Value to use for this operation.
 */
function smoothstep(value: number): number {
    const clampedValue = clamp(value, 0, 1);
    return clampedValue * clampedValue * (3 - 2 * clampedValue);
}

/**
 * Applies quintic ease-in-out interpolation.
 */
function easeInOutQuintic(progress: number): number {
    return progress * progress * progress * (progress * (progress * 6 - 15) + 10);
}

/**
 * Returns the angle equivalent closest to the reference angle.
 */
function nearestEquivalentAngle(angle: number, reference: number): number {
    return reference + normalizeRadians(angle - reference);
}

/**
 * Normalizes radians.
 */
function normalizeRadians(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * Creates globe rotation.
 */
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
