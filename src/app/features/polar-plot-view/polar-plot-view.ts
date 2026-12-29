import {
    AfterViewInit,
    Component,
    ElementRef,
    OnDestroy,
    effect,
    inject,
    input,
    signal,
    viewChild
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_SAMPLE_COUNT,
    SATELLITE_POSITION_SAMPLE_STRIDE,
    SATELLITE_POSITION_STRIDE,
    type SatelliteOrbit,
    type SatellitePositionSnapshot
} from "../map-view/engine/orbit/satellite-position.model";
import {
    getSatellitePositionProgress,
    interpolateSatelliteGlobePosition,
    interpolateSatelliteOrbitPosition
} from "../map-view/engine/orbit/satellite-position-interpolation";
import { SatellitePositionStore } from "../map-view/state/satellite-position.store";
import { SatelliteCatalogStore } from "../satellite-catalog/state/satellite-catalog.store";
import { UserLocationManager } from "../../core/services/user-location-manager";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";
import type { Satellite } from "../../core/models/satellite/satellite.model";
import type { GPSCoordinates } from "../../core/models/geo/gps-coordinates.model";
import { getViewportCenterOffset } from "../../core/utils/viewport-center-offset";
import {
    SatelliteNameLabelSprite,
    SATELLITE_NAME_LABEL_POSITION_OFFSET_CSS_PIXELS
} from "../../core/utils/satellite-name-label-sprite";
import {
    createTopocentricProjector,
    createTopocentricCoordinates,
    eciToEarthFixedGlobe,
    topocentricToPolar,
    topocentricToPlotPoint,
    type TopocentricProjector
} from "./engine/polar-projection";
import { PolarPlotCamera, type PolarPlotPanBounds } from "./polar-plot-camera";
import {
    SATELLITE_APPEARANCE,
    getSatelliteParticleAppearance
} from "../map-view/engine/satellite-appearance";
import { Button } from "../../shared/components/button/button";
import { SatelliteDecayStore } from "../satellite-decay/satellite-decay.store";

const MAX_DEVICE_PIXEL_RATIO = 1.5;
const HIT_RADIUS = 12;
const POINTER_DRAG_THRESHOLD = 3;
const ELEVATION_RING_ELEVATIONS = [30, 60] as const;
const AZIMUTH_SPOKE_STEP = 45;
const GRID_CIRCLE_GAP = 1;
const ELEVATION_LABEL_PADDING = 5;
const AZIMUTH_LABEL_BACKGROUND_PADDING_X = 10;
const AZIMUTH_LABEL_BACKGROUND_PADDING_Y = 10;
const SELECTED_ORBIT_LINE_WIDTH = 3.5;
const SELECTED_ORBIT_COLOR = "rgb(64 184 255)";
const SELECTED_ORBIT_OPACITY = 0.82;
const SELECTED_ORBIT_FUTURE_OPACITY = 0.24;
const SELECTED_ORBIT_REVEAL_DURATION_MS = 800;
const SATELLITE_APPEARANCE_SMOOTHING_MS = 200;
const HORIZON_HYSTERESIS_TANGENT = Math.tan((0.1 * Math.PI) / 180);

/**
 * Describes the marker appearance state contract.
 */
interface MarkerAppearanceState {
    opacity: number;
    grayLevel: number;
    pointSizeCssPixels: number;
}

/**
 * Describes the marker draw group contract.
 */
interface MarkerDrawGroup {
    readonly markers: PlotMarker[];
    readonly appearance: ReturnType<typeof getSatelliteParticleAppearance>;
}

/**
 * Describes the grid styles contract.
 */
interface GridStyles {
    readonly gridColor: string;
    readonly labelColor: string;
    readonly strongLabelColor: string;
}

/**
 * Describes the projected orbit point contract.
 */
interface ProjectedOrbitPoint {
    x: number;
    y: number;
    timestamp: number;
}

/**
 * Describes the plot marker contract.
 */
interface PlotMarker {
    readonly catalogIndex: number;
    active: boolean;
    appearanceState: MarkerAppearanceState | null;
    lastVisibleFrame: number;
    satellite: Satellite;
    east: number;
    north: number;
    up: number;
    horizontalRange: number;
    x: number;
    y: number;
}

/**
 * Describes the hovered marker contract.
 */
interface HoveredMarker extends PlotMarker {
    readonly azimuthDegrees: number;
    readonly elevationDegrees: number;
    readonly tooltipX: number;
    readonly tooltipY: number;
}

/**
 * Describes the orbit cache contract.
 */
interface OrbitCache {
    readonly orbit: SatelliteOrbit;
    readonly positions: readonly ({ x: number; y: number; z: number } | null)[];
}

/**
 * Provides the polar plot view.
 */
@Component({
    selector: "app-polar-plot-view",
    imports: [Button],
    host: {
        "[style.visibility]": "viewActive() ? 'visible' : 'hidden'"
    },
    styleUrl: "./polar-plot-view.scss",
    templateUrl: "./polar-plot-view.html"
})
export class PolarPlotView implements AfterViewInit, OnDestroy {
    public readonly viewActive = input(true);

    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly satellitePositions = inject(SatellitePositionStore);
    private readonly satelliteCatalog = inject(SatelliteCatalogStore);
    private readonly userLocationManager = inject(UserLocationManager);
    private readonly simulationClockManager = inject(SimulationClockManager);
    private readonly polarCamera = inject(PolarPlotCamera);
    private readonly satelliteDecay = inject(SatelliteDecayStore);

    protected readonly location = this.userLocationManager.location;
    protected readonly hoveredMarker = signal<HoveredMarker | null>(null);
    protected readonly visibleSatelliteCount = signal(0);
    protected readonly positionsReady = signal(false);

    private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>("plotCanvas");
    private drawingContext: CanvasRenderingContext2D | null = null;
    private hitTargets: PlotMarker[] = [];
    private readonly markers: PlotMarker[] = [];
    private readonly markerDrawGroups = new Map<number, MarkerDrawGroup>();
    /**
     * Catalog-indexed cache keeps marker objects stable across rendered frames.
     */
    private readonly markerCache: (PlotMarker | undefined)[] = [];
    private readonly interpolatedPositionScratch = { x: 0, y: 0, z: 0 };
    private readonly interpolatedOrbitPositionScratch = {
        globeX: 0,
        globeY: 0,
        globeZ: 0,
        longitude: 0,
        mercatorY: 0
    };
    private readonly topocentricScratch = createTopocentricCoordinates();
    private readonly orbitPathPoints: (ProjectedOrbitPoint | null)[] = [];
    private readonly orbitPathPointPool: ProjectedOrbitPoint[] = [];
    private readonly orbitSplitPointScratch: ProjectedOrbitPoint = { x: 0, y: 0, timestamp: 0 };
    private observerProjector: TopocentricProjector | null = null;
    private observerProjectorLatitude = Number.NaN;
    private observerProjectorLongitude = Number.NaN;
    private resizeObserver?: ResizeObserver;
    private animationFrame = 0;
    private drawFrame = 0;
    private initialized = false;
    private width = 0;
    private height = 0;
    private pixelRatio = 1;
    protected centerOffsetX = 0;
    protected centerOffsetY = 0;
    private orbitCache: OrbitCache | null = null;
    private orbitRevealCatalogIndex: number | null = null;
    private orbitRevealStartedAt = 0;
    private selectedSatelliteLabelSprite: SatelliteNameLabelSprite | null = null;
    private markerAppearanceAnimating = false;
    private lastAppearanceSelectedCatalogIndex: number | null = null;
    private lastMarkerAppearanceFrameTime = 0;
    private pointerClientX: number | null = null;
    private pointerClientY: number | null = null;
    private panPointerId: number | null = null;
    private panStartClientX = 0;
    private panStartClientY = 0;
    private panLastClientX = 0;
    private panLastClientY = 0;
    private panGestureStarted = false;
    private suppressNextClick = false;
    private gridStyles: GridStyles | null = null;

    /**
     * Creates a new polar plot view instance.
     */
    public constructor() {
        this.satellitePositions.positionStream
            .pipe(takeUntilDestroyed())
            .subscribe(() => this.requestDraw());

        effect(() => {
            if (!this.viewActive()) {
                if (this.animationFrame !== 0) cancelAnimationFrame(this.animationFrame);
                this.animationFrame = 0;
                return;
            }
            this.satellitePositions.positions();
            this.satellitePositions.selectedSatelliteCatalogIndex();
            this.satellitePositions.followedSatelliteCatalogIndex();
            this.satellitePositions.selectedOrbit();
            this.satellitePositions.orbitRevolutions();
            this.satelliteCatalog.satellites();
            this.satelliteDecay.decayedCatalogIndices();
            this.location();
            this.simulationClockManager.currentTime();
            this.simulationClockManager.isPlaying();
            this.polarCamera.zoom();
            this.polarCamera.pan();
            this.requestDraw();
        });
    }

    /**
     * Initializes behavior that depends on the component view.
     */
    public ngAfterViewInit(): void {
        this.initialized = true;
        const canvas = this.canvas().nativeElement;
        this.drawingContext = canvas.getContext("2d");
        if (typeof ResizeObserver !== "undefined") {
            this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
            this.resizeObserver.observe(canvas);
            const viewport = this.host.nativeElement.parentElement;
            if (viewport) this.resizeObserver.observe(viewport);
        } else {
            window.addEventListener("resize", this.resizeCanvas);
        }
        this.resizeCanvas();
        this.requestDraw();
    }

    /**
     * Releases resources when the component is destroyed.
     */
    public ngOnDestroy(): void {
        this.resizeObserver?.disconnect();
        if (!this.resizeObserver) window.removeEventListener("resize", this.resizeCanvas);
        if (this.animationFrame !== 0) cancelAnimationFrame(this.animationFrame);
    }

    /**
     * Requests location.
     */
    protected async requestLocation(): Promise<void> {
        await this.userLocationManager.getPosition();
    }

    /**
     * Handles pointer move events.
     */
    protected onPointerMove(event: PointerEvent): void {
        this.pointerClientX = event.clientX;
        this.pointerClientY = event.clientY;

        if (this.panPointerId === event.pointerId) {
            const deltaX = this.panGestureStarted
                ? event.clientX - this.panLastClientX
                : event.clientX - this.panStartClientX;
            const deltaY = this.panGestureStarted
                ? event.clientY - this.panLastClientY
                : event.clientY - this.panStartClientY;
            const distance = Math.hypot(
                event.clientX - this.panStartClientX,
                event.clientY - this.panStartClientY
            );

            if (this.panGestureStarted || distance >= POINTER_DRAG_THRESHOLD) {
                this.panGestureStarted = true;
                this.panLastClientX = event.clientX;
                this.panLastClientY = event.clientY;
                this.polarCamera.panBy(deltaX, deltaY, this.getPanBounds());
                this.hoveredMarker.set(null);
                this.canvas().nativeElement.style.cursor = "grabbing";
                this.requestDraw();
                return;
            }
        }

        this.updateHoveredMarker(true);
        this.requestDraw();
    }

    /** Starts a primary-pointer gesture that can pan the plot. */
    protected onPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || this.panPointerId !== null) return;

        this.panPointerId = event.pointerId;
        this.panStartClientX = event.clientX;
        this.panStartClientY = event.clientY;
        this.panLastClientX = event.clientX;
        this.panLastClientY = event.clientY;
        this.panGestureStarted = false;
        const canvas = this.canvas().nativeElement;
        canvas.setPointerCapture(event.pointerId);
        canvas.style.cursor = "grabbing";
    }

    /** Finishes a pan gesture after pointer release. */
    protected onPointerUp(event: PointerEvent): void {
        this.finishPanGesture(event, true);
    }

    /** Cancels a pan gesture if the browser interrupts pointer input. */
    protected onPointerCancel(event: PointerEvent): void {
        this.finishPanGesture(event, false);
    }

    /**
     * Handles pointer leave events.
     */
    protected onPointerLeave(): void {
        if (this.panPointerId !== null) return;
        this.pointerClientX = null;
        this.pointerClientY = null;
        this.hoveredMarker.set(null);
        this.canvas().nativeElement.style.cursor = "grab";
        this.requestDraw();
    }

    /**
     * Handles click events.
     */
    protected onClick(event: MouseEvent): void {
        if (this.suppressNextClick) {
            this.suppressNextClick = false;
            return;
        }
        const marker = this.findMarkerAt(event);
        if (marker) {
            const selectedCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
            if (selectedCatalogIndex !== null && marker.catalogIndex !== selectedCatalogIndex) {
                this.satellitePositions.clearSelectedSatellite();
                return;
            }
            this.satellitePositions.selectSatellite(marker.catalogIndex);
        } else if (!this.isOutsidePolarPlot(event)) {
            this.satellitePositions.clearSelectedSatellite();
        }
    }

    /** Recenters the plot when double-clicking outside the horizon ring. */
    protected onDoubleClick(event: MouseEvent): void {
        if (!this.isOutsidePolarPlot(event)) return;
        this.polarCamera.resetPan();
    }

    /**
     * Handles wheel events.
     */
    protected onWheel(event: WheelEvent): void {
        if (event.deltaY === 0) return;
        event.preventDefault();
        this.polarCamera.zoomBy(Math.exp(-event.deltaY * 0.001));
    }

    /**
     * Formats angle.
     */
    protected formatAngle(value: number): string {
        return `${value.toFixed(1)}°`;
    }

    /**
     * Resizes the polar plot canvas to match its displayed dimensions.
     */
    private readonly resizeCanvas = (): void => {
        if (!this.initialized) return;

        const canvas = this.canvas().nativeElement;
        const bounds = canvas.getBoundingClientRect();
        this.width = Math.max(1, bounds.width);
        this.height = Math.max(1, bounds.height);
        this.pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
        const pixelWidth = Math.max(1, Math.round(this.width * this.pixelRatio));
        const pixelHeight = Math.max(1, Math.round(this.height * this.pixelRatio));
        const viewportBounds = this.host.nativeElement.parentElement?.getBoundingClientRect();
        const centerOffset = getViewportCenterOffset(
            bounds,
            viewportBounds,
            pixelWidth,
            pixelHeight
        );
        const horizontalScale = pixelWidth / Math.max(bounds.width, 1);
        const verticalScale = pixelHeight / Math.max(bounds.height, 1);
        this.centerOffsetX = centerOffset.x / horizontalScale;
        this.centerOffsetY = centerOffset.y / verticalScale;
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        this.requestDraw();
    };

    /**
     * Requests draw.
     */
    private requestDraw(): void {
        if (!this.initialized || !this.viewActive() || this.animationFrame !== 0) return;
        this.animationFrame = requestAnimationFrame(() => {
            this.animationFrame = 0;
            this.draw();
        });
    }

    /** Finishes pointer tracking and keeps a drag from selecting a satellite. */
    private finishPanGesture(event: PointerEvent, suppressClick: boolean): void {
        if (this.panPointerId !== event.pointerId) return;

        this.suppressNextClick = suppressClick && this.panGestureStarted;
        this.panPointerId = null;
        this.panGestureStarted = false;
        this.pointerClientX = event.clientX;
        this.pointerClientY = event.clientY;
        this.updateHoveredMarker(true);
        this.requestDraw();
    }

    /** Lets the outer horizon ring reach, but not cross, the viewport center. */
    private getPanBounds(): PolarPlotPanBounds {
        return { maxDistance: this.getHorizonRadius() };
    }

    /** Returns the current horizon circle radius in CSS pixels. */
    private getHorizonRadius(): number {
        return Math.max(1, Math.min(this.width, this.height) * 0.42 * this.polarCamera.zoom());
    }

    /** Checks whether a pointer position falls outside the horizon ring. */
    private isOutsidePolarPlot(event: MouseEvent): boolean {
        const bounds = this.canvas().nativeElement.getBoundingClientRect();
        const deltaX = event.clientX - bounds.left - this.centerX();
        const deltaY = event.clientY - bounds.top - this.centerY();
        return Math.hypot(deltaX, deltaY) > this.getHorizonRadius();
    }

    protected centerX = signal(0);
    protected centerY = signal(0);

    /**
     * Draws the current layer.
     */
    private draw(): void {
        const context = this.drawingContext;
        if (!context) return;

        this.drawFrame += 1;
        context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
        context.clearRect(0, 0, this.width, this.height);
        const horizonRadius = this.getHorizonRadius();
        this.polarCamera.clampPan(this.getPanBounds());
        const pan = this.polarCamera.pan();
        this.centerX.set(this.width / 2 + this.centerOffsetX + pan.x);
        this.centerY.set(this.height / 2 - this.centerOffsetY + pan.y);
        this.drawGrid(context, this.centerX(), this.centerY(), horizonRadius);

        const observer = this.location();
        if (!observer) {
            this.drawLocationRequiredLabels(context, this.centerX(), this.centerY(), horizonRadius);
            this.hitTargets.length = 0;
            this.setVisibleSatelliteCount(0);
            this.updateHoveredMarker();
            return;
        }

        const snapshot = this.satellitePositions.positions();
        const satellites = this.satelliteCatalog.satellites();
        const selectedCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
        const decayedCatalogIndices = this.satelliteDecay.decayedCatalogIndices();
        this.positionsReady.set(snapshot !== null);
        const observerProjector = this.getObserverProjector(observer);
        let markers: PlotMarker[];
        if (snapshot) {
            markers = this.buildMarkers(
                snapshot,
                satellites,
                selectedCatalogIndex,
                decayedCatalogIndices,
                observerProjector,
                this.centerX(),
                this.centerY(),
                horizonRadius
            );
        } else {
            this.markers.length = 0;
            markers = this.markers;
        }
        const orbitRevealActive = this.drawSelectedOrbit(
            context,
            observerProjector,
            this.centerX(),
            this.centerY(),
            horizonRadius
        );
        const markerAppearanceAnimating = this.drawMarkers(context, markers, selectedCatalogIndex);
        const selectedOrbit = this.satellitePositions.selectedOrbit();
        const selectedOrbitIsVisible =
            selectedOrbit !== null && !decayedCatalogIndices.has(selectedOrbit.catalogIndex);

        this.hitTargets = markers;
        let activeMarkerCount = 0;
        for (const marker of markers) {
            if (marker.active) activeMarkerCount += 1;
        }
        this.setVisibleSatelliteCount(activeMarkerCount);
        this.updateHoveredMarker();
        if (
            orbitRevealActive ||
            markerAppearanceAnimating ||
            (this.simulationClockManager.isPlaying() &&
                (markers.length > 0 || selectedOrbitIsVisible))
        ) {
            this.requestDraw();
        }
    }

    /**
     * Draws location required labels.
     */
    private drawLocationRequiredLabels(
        context: CanvasRenderingContext2D,
        centerX: number,
        centerY: number,
        horizonRadius: number
    ): void {
        const fontSize = 12;
        const horizontalPadding = 9;
        const verticalPadding = 5;

        context.save();
        context.font = `${fontSize}px "JetBrains-Regular", monospace`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillStyle = "rgba(0, 0, 0, 0.8)";
        context.strokeStyle = "red";
        context.lineWidth = 1;

        const labelWidth = context.measureText("LOCATION REQUIRED").width + horizontalPadding * 2;
        const labelHeight = fontSize + verticalPadding * 2;
        const innerRingRadius = horizonRadius * (1 - ELEVATION_RING_ELEVATIONS[1] / 90);
        const outerRingRadius = horizonRadius * (1 - ELEVATION_RING_ELEVATIONS[0] / 90);
        const labelOffset = (innerRingRadius + outerRingRadius) / 2;

        for (const centerYOffset of [-labelOffset, labelOffset]) {
            const labelY = centerY + centerYOffset;
            const left = centerX - labelWidth / 2;
            const top = labelY - labelHeight / 2;
            context.fillRect(left, top, labelWidth, labelHeight);
            context.strokeRect(left, top, labelWidth, labelHeight);
            context.fillStyle = "red";
            context.fillText("LOCATION REQUIRED", centerX, labelY);
            context.fillStyle = "rgba(0, 0, 0, 0.8)";
        }

        context.restore();
    }

    /**
     * Draws grid.
     */
    private drawGrid(
        context: CanvasRenderingContext2D,
        centerX: number,
        centerY: number,
        horizonRadius: number
    ): void {
        const { gridColor, labelColor, strongLabelColor } = this.getGridStyles();

        context.save();
        context.strokeStyle = gridColor;
        context.fillStyle = labelColor;
        context.lineWidth = 1;
        context.font = "11px JetBrains-Regular, Arial, sans-serif";
        context.textBaseline = "middle";

        const elevationLabels: { label: string; radius: number }[] = [];
        const elevationRings: { radius: number; lineWidth: number }[] = [];
        for (const elevation of ELEVATION_RING_ELEVATIONS) {
            const radius = horizonRadius * (1 - elevation / 90);
            elevationLabels.push({ label: String(elevation) + "\u00b0", radius });
            elevationRings.push({ radius, lineWidth: 1 });
            context.beginPath();
            context.arc(centerX, centerY, radius, 0, Math.PI * 2);
            context.stroke();
        }

        context.beginPath();
        context.arc(centerX, centerY, horizonRadius, 0, Math.PI * 2);
        context.strokeStyle = strongLabelColor;
        context.lineWidth = 1.5;
        context.stroke();
        elevationRings.push({ radius: horizonRadius, lineWidth: 1.5 });

        const smallestCircle = elevationRings.reduce((smallest, ring) =>
            ring.radius < smallest.radius ? ring : smallest
        );

        context.strokeStyle = gridColor;
        const horizontalLineWidth = 1;
        if (centerY >= 0 && centerY <= this.height) {
            drawLineWithCircleGaps(
                context,
                centerX,
                centerY,
                1,
                0,
                -centerX,
                this.width - centerX,
                elevationRings,
                horizontalLineWidth
            );
        }

        for (let azimuth = 0; azimuth < 360; azimuth += AZIMUTH_SPOKE_STEP) {
            const angle = (azimuth * Math.PI) / 180;
            const isCardinal = azimuth % 90 === 0;
            const isHorizontal = azimuth === 90 || azimuth === 270;
            const label = compassLabel(azimuth);
            const labelDirectionX = Math.sin(angle);
            const labelDirectionY = -Math.cos(angle);

            if (!isHorizontal) {
                const directionX = Math.sin(angle);
                const directionY = -Math.cos(angle);
                const lineWidth = isCardinal ? 1 : 0.75;
                const isDiagonal = !isCardinal;
                const startRadius = isDiagonal
                    ? smallestCircle.radius +
                      getCircleClearance(lineWidth, smallestCircle.lineWidth)
                    : 0;
                const endRadius = isDiagonal
                    ? getRayExitDistance(
                          centerX,
                          centerY,
                          directionX,
                          directionY,
                          this.width,
                          this.height
                      )
                    : horizonRadius;

                if (endRadius > startRadius) {
                    context.strokeStyle = gridColor;
                    drawLineWithCircleGaps(
                        context,
                        centerX,
                        centerY,
                        directionX,
                        directionY,
                        startRadius,
                        endRadius,
                        elevationRings,
                        lineWidth
                    );
                }
            }

            const labelBoxWidth =
                context.measureText(label).width + AZIMUTH_LABEL_BACKGROUND_PADDING_X * 2;
            const labelBoxHeight = 14 + AZIMUTH_LABEL_BACKGROUND_PADDING_Y * 2;
            const labelRadius = getOutsideCircleLabelRadius(
                horizonRadius,
                labelDirectionX,
                labelDirectionY,
                labelBoxWidth,
                labelBoxHeight,
                1.5,
                GRID_CIRCLE_GAP
            );
            const labelX = centerX + labelDirectionX * labelRadius;
            const labelY = centerY + labelDirectionY * labelRadius;

            context.fillStyle = "#000";
            context.fillRect(
                labelX - labelBoxWidth / 2,
                labelY - labelBoxHeight / 2,
                labelBoxWidth,
                labelBoxHeight
            );
            context.fillStyle = isCardinal ? strongLabelColor : labelColor;
            context.textAlign = "center";
            context.fillText(label, labelX, labelY);
        }

        context.textBaseline = "top";
        const elevationLabelBoxTop = centerY + horizontalLineWidth / 2;
        const elevationLabelBoxHeight = 14 + ELEVATION_LABEL_PADDING * 2;
        for (const elevationLabel of elevationLabels) {
            const labelBoxWidth =
                context.measureText(elevationLabel.label).width + ELEVATION_LABEL_PADDING * 2;
            const labelBoxLeft =
                centerX +
                getElevationLabelLeftEdge(elevationLabel.radius, 1, elevationLabelBoxTop - centerY);
            context.fillStyle = "#000";
            context.fillRect(
                labelBoxLeft,
                elevationLabelBoxTop,
                labelBoxWidth,
                elevationLabelBoxHeight
            );
            context.fillStyle = labelColor;
            context.textAlign = "left";
            context.fillText(
                elevationLabel.label,
                labelBoxLeft + ELEVATION_LABEL_PADDING,
                elevationLabelBoxTop + ELEVATION_LABEL_PADDING
            );
        }

        const zeroElevationLabel = "0\u00b0";
        const zeroElevationBoxWidth =
            context.measureText(zeroElevationLabel).width + ELEVATION_LABEL_PADDING * 2;
        const zeroElevationBoxRight =
            centerX +
            getElevationLabelRightEdge(
                horizonRadius,
                1.5,
                elevationLabelBoxTop - centerY + elevationLabelBoxHeight
            );
        const zeroElevationBoxLeft = zeroElevationBoxRight - zeroElevationBoxWidth;
        context.fillStyle = "#000";
        context.fillRect(
            zeroElevationBoxLeft,
            elevationLabelBoxTop,
            zeroElevationBoxWidth,
            elevationLabelBoxHeight
        );
        context.fillStyle = labelColor;
        context.textAlign = "left";
        context.fillText(
            zeroElevationLabel,
            zeroElevationBoxLeft + ELEVATION_LABEL_PADDING,
            elevationLabelBoxTop + ELEVATION_LABEL_PADDING
        );

        const zenithLabel = "90\u00b0";
        const zenithBoxWidth = context.measureText(zenithLabel).width + ELEVATION_LABEL_PADDING * 2;
        const zenithBoxLeft = centerX + horizontalLineWidth / 2;
        context.fillStyle = "#000";
        context.fillRect(
            zenithBoxLeft,
            elevationLabelBoxTop,
            zenithBoxWidth,
            elevationLabelBoxHeight
        );
        context.fillStyle = labelColor;
        context.textAlign = "left";
        context.fillText(
            zenithLabel,
            zenithBoxLeft + ELEVATION_LABEL_PADDING,
            elevationLabelBoxTop + ELEVATION_LABEL_PADDING
        );
        context.restore();
    }

    /**
     * Returns grid styles.
     */
    private getGridStyles(): GridStyles {
        if (this.gridStyles) return this.gridStyles;
        const styles = getComputedStyle(this.canvas().nativeElement);
        this.gridStyles = {
            gridColor: styles.getPropertyValue("--surface-300").trim() || "rgb(255 255 255 / 14%)",
            labelColor: styles.getPropertyValue("--surface-500").trim() || "rgb(255 255 255 / 48%)",
            strongLabelColor:
                styles.getPropertyValue("--surface-700").trim() || "rgb(255 255 255 / 84%)"
        };
        return this.gridStyles;
    }

    /**
     * Builds markers.
     */
    private buildMarkers(
        snapshot: SatellitePositionSnapshot,
        satellites: readonly Satellite[],
        selectedCatalogIndex: number | null,
        decayedCatalogIndices: ReadonlySet<number>,
        observerProjector: TopocentricProjector,
        centerX: number,
        centerY: number,
        horizonRadius: number
    ): PlotMarker[] {
        const satelliteCount = Math.floor(snapshot.positions.length / SATELLITE_POSITION_STRIDE);
        const hasValidSnapshot = !(
            snapshot.validPositionMask.length !== satelliteCount ||
            snapshot.activeSatelliteMask.length !== satelliteCount ||
            snapshot.catalogIndices.length !== satelliteCount ||
            snapshot.sampleTimings.length < satelliteCount * 2
        );

        const simulationTime = this.simulationClockManager.getCurrentTime();
        const selectedOrbit = this.satellitePositions.selectedOrbit();
        const selectedOrbitPosition =
            selectedCatalogIndex !== null &&
            !decayedCatalogIndices.has(selectedCatalogIndex) &&
            selectedOrbit?.catalogIndex === selectedCatalogIndex
                ? interpolateSatelliteOrbitPosition(
                      selectedOrbit,
                      simulationTime,
                      this.interpolatedOrbitPositionScratch
                  )
                : null;
        const markers = this.markers;
        markers.length = 0;
        let selectedSatelliteRowFound = false;
        if (hasValidSnapshot) {
            for (let positionIndex = 0; positionIndex < satelliteCount; positionIndex += 1) {
                const catalogIndex = snapshot.catalogIndices[positionIndex];
                if (decayedCatalogIndices.has(catalogIndex)) continue;
                const isSelected = catalogIndex === selectedCatalogIndex;
                const isActive = snapshot.activeSatelliteMask[positionIndex] !== 0;
                if (isSelected) selectedSatelliteRowFound = true;
                const orbitPosition = isSelected ? selectedOrbitPosition : null;
                if (orbitPosition === null && snapshot.validPositionMask[positionIndex] === 0) {
                    continue;
                }

                const satellite = satellites[catalogIndex];
                if (!satellite) continue;

                let globeX: number;
                let globeY: number;
                let globeZ: number;
                if (orbitPosition) {
                    globeX = orbitPosition.globeX;
                    globeY = orbitPosition.globeY;
                    globeZ = orbitPosition.globeZ;
                } else {
                    const timingOffset = positionIndex * 2;
                    const sampleDuration =
                        snapshot.sampleTimings[timingOffset + 1] || snapshot.sampleDurationMs;
                    const progress = getSatellitePositionProgress(
                        simulationTime,
                        snapshot.sampleTime + snapshot.sampleTimings[timingOffset],
                        sampleDuration
                    );
                    const position = interpolatePolarGlobePosition(
                        snapshot.positions,
                        positionIndex * SATELLITE_POSITION_STRIDE,
                        progress,
                        this.interpolatedPositionScratch
                    );
                    globeX = position.x;
                    globeY = position.y;
                    globeZ = position.z;
                }
                const topocentric = this.topocentricScratch;
                let marker = this.markerCache[catalogIndex];
                if (
                    marker &&
                    marker.active !== isActive &&
                    selectedCatalogIndex === null &&
                    marker.appearanceState
                ) {
                    this.markerAppearanceAnimating = true;
                }
                const wasVisible = marker?.lastVisibleFrame === this.drawFrame - 1;
                if (
                    !observerProjector(globeX, globeY, globeZ, topocentric) ||
                    topocentric.up <
                        -(wasVisible ? topocentric.horizontalRange * HORIZON_HYSTERESIS_TANGENT : 0)
                ) {
                    continue;
                }
                if (!marker) {
                    marker = {
                        catalogIndex,
                        active: isActive,
                        appearanceState: null,
                        lastVisibleFrame: this.drawFrame,
                        satellite,
                        east: topocentric.east,
                        north: topocentric.north,
                        up: topocentric.up,
                        horizontalRange: topocentric.horizontalRange,
                        x: 0,
                        y: 0
                    };
                    this.markerCache[catalogIndex] = marker;
                } else {
                    marker.active = isActive;
                    marker.satellite = satellite;
                    marker.east = topocentric.east;
                    marker.north = topocentric.north;
                    marker.up = topocentric.up;
                    marker.horizontalRange = topocentric.horizontalRange;
                }
                marker.lastVisibleFrame = this.drawFrame;
                topocentricToPlotPoint(topocentric, centerX, centerY, horizonRadius, marker);
                markers.push(marker);
            }
        }

        if (
            selectedOrbitPosition &&
            !selectedSatelliteRowFound &&
            selectedCatalogIndex !== null &&
            !decayedCatalogIndices.has(selectedCatalogIndex)
        ) {
            const selectedSatellite = satellites[selectedCatalogIndex];
            if (selectedSatellite) {
                const topocentric = this.topocentricScratch;
                let marker = this.markerCache[selectedCatalogIndex];
                const wasVisible = marker?.lastVisibleFrame === this.drawFrame - 1;
                if (
                    observerProjector(
                        selectedOrbitPosition.globeX,
                        selectedOrbitPosition.globeY,
                        selectedOrbitPosition.globeZ,
                        topocentric
                    ) &&
                    topocentric.up >=
                        -(wasVisible ? topocentric.horizontalRange * HORIZON_HYSTERESIS_TANGENT : 0)
                ) {
                    if (!marker) {
                        marker = {
                            catalogIndex: selectedCatalogIndex,
                            active: true,
                            appearanceState: null,
                            lastVisibleFrame: this.drawFrame,
                            satellite: selectedSatellite,
                            east: topocentric.east,
                            north: topocentric.north,
                            up: topocentric.up,
                            horizontalRange: topocentric.horizontalRange,
                            x: 0,
                            y: 0
                        };
                        this.markerCache[selectedCatalogIndex] = marker;
                    } else {
                        marker.active = true;
                        marker.satellite = selectedSatellite;
                        marker.east = topocentric.east;
                        marker.north = topocentric.north;
                        marker.up = topocentric.up;
                        marker.horizontalRange = topocentric.horizontalRange;
                    }
                    marker.lastVisibleFrame = this.drawFrame;
                    topocentricToPlotPoint(topocentric, centerX, centerY, horizonRadius, marker);
                    markers.push(marker);
                }
            }
        }
        return markers;
    }

    /**
     * Draws markers.
     */
    private drawMarkers(
        context: CanvasRenderingContext2D,
        markers: readonly PlotMarker[],
        selectedCatalogIndex: number | null
    ): boolean {
        const hoveredCatalogIndex = this.hoveredMarker()?.catalogIndex ?? null;
        const now = performance.now();
        const canBatch =
            selectedCatalogIndex === this.lastAppearanceSelectedCatalogIndex &&
            !this.markerAppearanceAnimating;

        if (canBatch) {
            // Stable particle groups share one path fill instead of one fill per satellite.
            const activeAppearance = getSatelliteParticleAppearance(false, true);
            const inactiveAppearance = getSatelliteParticleAppearance(false, false);
            for (const marker of markers) {
                const selected = marker.catalogIndex === selectedCatalogIndex;
                const emphasized = selectedCatalogIndex === null ? marker.active : selected;
                const target = getSatelliteParticleAppearance(selected, emphasized);
                if (marker.appearanceState) {
                    marker.appearanceState.opacity = target.opacity;
                    marker.appearanceState.grayLevel = target.grayLevel;
                } else {
                    marker.appearanceState = {
                        opacity: target.opacity,
                        grayLevel: target.grayLevel,
                        pointSizeCssPixels: target.pointSizeCssPixels
                    };
                }
            }
            context.save();
            if (selectedCatalogIndex === null) {
                this.drawMarkerBatch(
                    context,
                    markers,
                    null,
                    false,
                    activeAppearance,
                    hoveredCatalogIndex,
                    true
                );
                this.drawMarkerBatch(
                    context,
                    markers,
                    null,
                    false,
                    inactiveAppearance,
                    hoveredCatalogIndex,
                    false
                );
            } else {
                this.drawMarkerBatch(
                    context,
                    markers,
                    selectedCatalogIndex,
                    false,
                    inactiveAppearance,
                    hoveredCatalogIndex
                );
                const selectedMarker = this.drawMarkerBatch(
                    context,
                    markers,
                    selectedCatalogIndex,
                    true,
                    getSatelliteParticleAppearance(true, true),
                    hoveredCatalogIndex
                );
                if (selectedMarker) {
                    this.drawSelectedSatelliteLabel(context, selectedMarker);
                }
            }
            context.restore();
            this.lastMarkerAppearanceFrameTime = now;
            this.markerAppearanceAnimating = false;
            return false;
        }

        const elapsed = this.lastMarkerAppearanceFrameTime
            ? Math.min(50, Math.max(0, now - this.lastMarkerAppearanceFrameTime))
            : 1000 / 60;
        this.lastMarkerAppearanceFrameTime = now;
        const blend = 1 - Math.exp(-elapsed / SATELLITE_APPEARANCE_SMOOTHING_MS);
        let appearanceAnimating = false;
        let selectedMarker: PlotMarker | undefined;
        for (const group of this.markerDrawGroups.values()) group.markers.length = 0;

        context.save();
        for (const marker of markers) {
            const selected = marker.catalogIndex === selectedCatalogIndex;
            if (selected) selectedMarker = marker;
            const emphasized = selectedCatalogIndex === null ? marker.active : selected;
            const targetAppearance = getSatelliteParticleAppearance(selected, emphasized);
            let appearanceState = marker.appearanceState;
            if (!appearanceState) {
                appearanceState = {
                    opacity: targetAppearance.opacity,
                    grayLevel: targetAppearance.grayLevel,
                    pointSizeCssPixels: targetAppearance.pointSizeCssPixels
                };
                marker.appearanceState = appearanceState;
            }
            appearanceState.opacity += (targetAppearance.opacity - appearanceState.opacity) * blend;
            appearanceState.grayLevel +=
                (targetAppearance.grayLevel - appearanceState.grayLevel) * blend;
            appearanceState.pointSizeCssPixels +=
                (targetAppearance.pointSizeCssPixels - appearanceState.pointSizeCssPixels) * blend;
            if (Math.abs(targetAppearance.opacity - appearanceState.opacity) < 0.002) {
                appearanceState.opacity = targetAppearance.opacity;
            } else {
                appearanceAnimating = true;
            }
            if (Math.abs(targetAppearance.grayLevel - appearanceState.grayLevel) < 0.002) {
                appearanceState.grayLevel = targetAppearance.grayLevel;
            } else {
                appearanceAnimating = true;
            }
            if (
                Math.abs(targetAppearance.pointSizeCssPixels - appearanceState.pointSizeCssPixels) <
                0.05
            ) {
                appearanceState.pointSizeCssPixels = targetAppearance.pointSizeCssPixels;
            } else {
                appearanceAnimating = true;
            }
            const opacityBin = Math.round(appearanceState.opacity * 255);
            const grayBin = Math.round(appearanceState.grayLevel * 255);
            const pointSizeBin = Math.round(appearanceState.pointSizeCssPixels * 10);
            const groupKey =
                (selected ? 1 << 30 : 0) | (pointSizeBin << 16) | (opacityBin << 8) | grayBin;
            let group = this.markerDrawGroups.get(groupKey);
            if (!group) {
                group = {
                    markers: [],
                    appearance: {
                        ...targetAppearance,
                        pointSizeCssPixels: pointSizeBin / 10,
                        opacity: opacityBin / 255,
                        grayLevel: grayBin / 255
                    }
                };
                this.markerDrawGroups.set(groupKey, group);
            }
            group.markers.push(marker);
        }
        for (const group of this.markerDrawGroups.values()) {
            if (group.markers.length > 0) {
                this.drawMarkerGroup(context, group.markers, group.appearance, hoveredCatalogIndex);
            }
        }
        if (selectedMarker) this.drawSelectedSatelliteLabel(context, selectedMarker);
        context.restore();
        this.lastAppearanceSelectedCatalogIndex = selectedCatalogIndex;
        this.markerAppearanceAnimating = appearanceAnimating;
        return appearanceAnimating;
    }

    /**
     * Draws marker batch.
     */
    private drawMarkerBatch(
        context: CanvasRenderingContext2D,
        markers: readonly PlotMarker[],
        selectedCatalogIndex: number | null,
        selectedGroup: boolean,
        appearance: ReturnType<typeof getSatelliteParticleAppearance>,
        hoveredCatalogIndex: number | null,
        activeGroup: boolean | null = null
    ): PlotMarker | undefined {
        const radius = appearance.pointSizeCssPixels / 2;
        const gray = Math.round(appearance.grayLevel * 255);
        let markerCount = 0;
        let hoveredMarker: PlotMarker | undefined;
        let selectedMarker: PlotMarker | undefined;

        context.beginPath();
        for (const marker of markers) {
            if (
                selectedCatalogIndex !== null &&
                (marker.catalogIndex === selectedCatalogIndex) !== selectedGroup
            ) {
                continue;
            }
            if (activeGroup !== null && marker.active !== activeGroup) continue;
            context.moveTo(marker.x + radius, marker.y);
            context.arc(marker.x, marker.y, radius, 0, Math.PI * 2);
            markerCount += 1;
            if (marker.catalogIndex === hoveredCatalogIndex) hoveredMarker = marker;
            if (selectedGroup && marker.catalogIndex === selectedCatalogIndex) {
                selectedMarker = marker;
            }
        }

        if (markerCount === 0) return undefined;
        context.fillStyle = `rgb(${gray} ${gray} ${gray})`;
        context.globalAlpha = appearance.opacity;
        context.fill();
        if (hoveredMarker?.active) {
            this.drawHoverRing(context, hoveredMarker, appearance.pointSizeCssPixels);
        }
        return selectedGroup ? selectedMarker : hoveredMarker;
    }

    /**
     * Draws marker group.
     */
    private drawMarkerGroup(
        context: CanvasRenderingContext2D,
        markers: readonly PlotMarker[],
        appearance: ReturnType<typeof getSatelliteParticleAppearance>,
        hoveredCatalogIndex: number | null
    ): void {
        const radius = appearance.pointSizeCssPixels / 2;
        const gray = Math.round(appearance.grayLevel * 255);
        let hoveredMarker: PlotMarker | undefined;

        context.beginPath();
        for (const marker of markers) {
            context.moveTo(marker.x + radius, marker.y);
            context.arc(marker.x, marker.y, radius, 0, Math.PI * 2);
            if (marker.catalogIndex === hoveredCatalogIndex) hoveredMarker = marker;
        }

        context.fillStyle = `rgb(${gray} ${gray} ${gray})`;
        context.globalAlpha = appearance.opacity;
        context.fill();
        if (hoveredMarker?.active) {
            this.drawHoverRing(context, hoveredMarker, appearance.pointSizeCssPixels);
        }
    }

    /**
     * Draws selected satellite label.
     */
    private drawSelectedSatelliteLabel(
        context: CanvasRenderingContext2D,
        marker: PlotMarker
    ): void {
        const sprite =
            this.selectedSatelliteLabelSprite ??
            (this.selectedSatelliteLabelSprite = new SatelliteNameLabelSprite(
                this.canvas().nativeElement
            ));
        sprite.update(marker.satellite.name, this.pixelRatio);
        context.globalAlpha = 1;
        sprite.draw(context, marker.x, marker.y + SATELLITE_NAME_LABEL_POSITION_OFFSET_CSS_PIXELS);
    }

    /**
     * Draws hover ring.
     */
    private drawHoverRing(
        context: CanvasRenderingContext2D,
        marker: PlotMarker,
        pointSizeCssPixels: number
    ): void {
        const ring = SATELLITE_APPEARANCE.hoverRing;
        const radius = pointSizeCssPixels / 2 + ring.gapCssPixels + ring.widthCssPixels / 2;
        context.save();
        context.globalAlpha = 1;
        context.beginPath();
        context.arc(marker.x, marker.y, radius, 0, Math.PI * 2);
        context.strokeStyle = "white";
        context.lineWidth = ring.widthCssPixels;
        context.stroke();
        context.restore();
    }

    /**
     * Draws selected orbit.
     */
    private drawSelectedOrbit(
        context: CanvasRenderingContext2D,
        observerProjector: TopocentricProjector,
        centerX: number,
        centerY: number,
        horizonRadius: number
    ): boolean {
        const orbit = this.satellitePositions.selectedOrbit();
        if (!orbit) {
            this.orbitCache = null;
            this.orbitRevealCatalogIndex = null;
            this.orbitRevealStartedAt = 0;
            return false;
        }
        if (this.satelliteDecay.decayedCatalogIndices().has(orbit.catalogIndex)) return false;

        const orbitCache = this.getOrbitCache(orbit);
        if (!orbitCache) return false;
        if (this.orbitRevealCatalogIndex !== orbit.catalogIndex) {
            this.orbitRevealCatalogIndex = orbit.catalogIndex;
            this.orbitRevealStartedAt = performance.now();
        }

        const revealProgress = Math.min(
            1,
            Math.max(
                0,
                (performance.now() - this.orbitRevealStartedAt) / SELECTED_ORBIT_REVEAL_DURATION_MS
            )
        );
        const easedRevealProgress = revealProgress * revealProgress * (3 - 2 * revealProgress);
        const sampleCount = orbitCache.positions.length;
        const simulationTime = this.simulationClockManager.getCurrentTime();
        const predictionEndTime =
            simulationTime + this.satellitePositions.orbitRevolutions() * orbit.periodMs;
        /**
         * Projects a satellite position into the visible polar plot area.
         */
        const projectVisiblePosition = (
            globeX: number,
            globeY: number,
            globeZ: number,
            result: ProjectedOrbitPoint
        ): boolean => {
            const topocentric = this.topocentricScratch;
            if (!observerProjector(globeX, globeY, globeZ, topocentric) || topocentric.up < 0) {
                return false;
            }
            topocentricToPlotPoint(topocentric, centerX, centerY, horizonRadius, result);
            return true;
        };

        const simulationTimeWithinOrbit =
            simulationTime >= orbit.sampleTime &&
            simulationTime <= orbit.sampleTime + orbit.durationMs;
        const interpolatedPosition = interpolateSatelliteOrbitPosition(
            orbit,
            simulationTime,
            this.interpolatedOrbitPositionScratch
        );
        const splitPointVisible =
            interpolatedPosition !== null &&
            projectVisiblePosition(
                interpolatedPosition.globeX,
                interpolatedPosition.globeY,
                interpolatedPosition.globeZ,
                this.orbitSplitPointScratch
            );
        this.orbitSplitPointScratch.timestamp = simulationTime;

        const pathPoints = this.orbitPathPoints;
        let pathLength = 0;
        let revealAnchorIndex = -1;
        for (let sample = 0; sample < sampleCount; sample += 1) {
            const timestamp = orbit.sampleTime + (orbit.durationMs * sample) / (sampleCount - 1);
            if (
                simulationTimeWithinOrbit &&
                revealAnchorIndex === -1 &&
                timestamp >= simulationTime
            ) {
                revealAnchorIndex = pathLength;
                if (splitPointVisible) {
                    const splitPoint = this.getOrbitPathPoint(pathLength);
                    splitPoint.x = this.orbitSplitPointScratch.x;
                    splitPoint.y = this.orbitSplitPointScratch.y;
                    splitPoint.timestamp = simulationTime;
                    pathPoints[pathLength] = splitPoint;
                } else {
                    pathPoints[pathLength] = null;
                }
                pathLength += 1;
            }

            const pathPoint = this.getOrbitPathPoint(pathLength);
            const position = orbitCache.positions[sample];
            if (position && projectVisiblePosition(position.x, position.y, position.z, pathPoint)) {
                pathPoint.timestamp = timestamp;
                pathPoints[pathLength] = pathPoint;
            } else {
                pathPoints[pathLength] = null;
            }
            pathLength += 1;
        }
        pathPoints.length = pathLength;

        if (!simulationTimeWithinOrbit) {
            revealAnchorIndex = simulationTime < orbit.sampleTime ? 0 : pathPoints.length - 1;
        }
        if (revealAnchorIndex === -1) revealAnchorIndex = pathPoints.length - 1;

        let visibleAnchorIndex = revealAnchorIndex;
        if (!pathPoints[visibleAnchorIndex]) {
            while (visibleAnchorIndex < pathLength && !pathPoints[visibleAnchorIndex]) {
                visibleAnchorIndex += 1;
            }
            if (visibleAnchorIndex >= pathLength) visibleAnchorIndex = -1;
            if (visibleAnchorIndex === -1) {
                for (
                    let index = Math.min(revealAnchorIndex - 1, pathLength - 1);
                    index >= 0;
                    index -= 1
                ) {
                    if (pathPoints[index]) {
                        visibleAnchorIndex = index;
                        break;
                    }
                }
            }
        }
        if (visibleAnchorIndex === -1) return false;

        let passStart = visibleAnchorIndex;
        let passEnd = visibleAnchorIndex;
        while (passStart > 0 && pathPoints[passStart - 1]) passStart -= 1;
        while (passEnd + 1 < pathLength && pathPoints[passEnd + 1]) passEnd += 1;
        const activePassLength = passEnd - passStart + 1;

        let futureStart = 0;
        while (
            futureStart < activePassLength &&
            pathPoints[passStart + futureStart]!.timestamp < simulationTime
        ) {
            futureStart += 1;
        }
        let pastEnd = activePassLength - 1;
        while (pastEnd >= 0 && pathPoints[passStart + pastEnd]!.timestamp > simulationTime) {
            pastEnd -= 1;
        }

        context.save();
        context.strokeStyle = SELECTED_ORBIT_COLOR;
        context.lineWidth = SELECTED_ORBIT_LINE_WIDTH;
        context.lineCap = "square";
        context.lineJoin = "bevel";
        context.beginPath();
        context.arc(
            centerX,
            centerY,
            Math.max(0, horizonRadius - SELECTED_ORBIT_LINE_WIDTH / 2),
            0,
            Math.PI * 2
        );
        context.clip();
        if (splitPointVisible) {
            const markerClearance =
                getSatelliteParticleAppearance(true, true).pointSizeCssPixels / 2 + 0.75;
            context.beginPath();
            context.rect(0, 0, this.width, this.height);
            context.moveTo(
                this.orbitSplitPointScratch.x + markerClearance,
                this.orbitSplitPointScratch.y
            );
            context.arc(
                this.orbitSplitPointScratch.x,
                this.orbitSplitPointScratch.y,
                markerClearance,
                0,
                Math.PI * 2
            );
            context.clip("evenodd");
        }
        const revealEndIndex = Math.max(0, (activePassLength - 1) * easedRevealProgress);
        /**
         * Draws a satellite orbit path on the polar plot.
         */
        const drawPath = (
            startIndex: number,
            endIndex: number,
            opacity: number,
            endTime = Number.POSITIVE_INFINITY
        ) => {
            context.beginPath();
            let segmentOpen = false;
            for (let revealIndex = startIndex; revealIndex <= endIndex; revealIndex += 1) {
                const pathIndex = passStart + revealIndex;
                const point = pathPoints[pathIndex];
                if (!point) {
                    segmentOpen = false;
                    continue;
                }
                if (point.timestamp > endTime) {
                    const previous = pathPoints[pathIndex - 1];
                    if (segmentOpen && previous && previous.timestamp < endTime) {
                        const progress =
                            (endTime - previous.timestamp) / (point.timestamp - previous.timestamp);
                        context.lineTo(
                            previous.x + (point.x - previous.x) * progress,
                            previous.y + (point.y - previous.y) * progress
                        );
                    }
                    break;
                }
                if (revealIndex > revealEndIndex) {
                    const previous = pathPoints[pathIndex - 1];
                    if (segmentOpen && previous && revealIndex - 1 < revealEndIndex) {
                        const previousRevealIndex = revealIndex - 1;
                        const progress =
                            (revealEndIndex - previousRevealIndex) /
                            (revealIndex - previousRevealIndex);
                        context.lineTo(
                            previous.x + (point.x - previous.x) * progress,
                            previous.y + (point.y - previous.y) * progress
                        );
                    }
                    break;
                }
                if (segmentOpen) context.lineTo(point.x, point.y);
                else context.moveTo(point.x, point.y);
                segmentOpen = true;
            }
            context.globalAlpha = opacity;
            context.stroke();
        };
        drawPath(
            futureStart,
            activePassLength - 1,
            SELECTED_ORBIT_FUTURE_OPACITY,
            predictionEndTime
        );
        drawPath(0, pastEnd, SELECTED_ORBIT_OPACITY);

        context.beginPath();
        let futurePassOpen = false;
        for (let pathIndex = passEnd + 1; pathIndex < pathLength; pathIndex += 1) {
            const point = pathPoints[pathIndex];
            if (!point) {
                futurePassOpen = false;
                continue;
            }
            if (point.timestamp > predictionEndTime) {
                const previous = pathPoints[pathIndex - 1];
                if (futurePassOpen && previous && previous.timestamp < predictionEndTime) {
                    const progress =
                        (predictionEndTime - previous.timestamp) /
                        (point.timestamp - previous.timestamp);
                    context.lineTo(
                        previous.x + (point.x - previous.x) * progress,
                        previous.y + (point.y - previous.y) * progress
                    );
                }
                break;
            }
            if (futurePassOpen) context.lineTo(point.x, point.y);
            else context.moveTo(point.x, point.y);
            futurePassOpen = true;
        }
        context.globalAlpha = SELECTED_ORBIT_FUTURE_OPACITY;
        context.stroke();
        context.restore();
        return revealProgress < 1;
    }

    /**
     * Returns orbit path point.
     */
    private getOrbitPathPoint(index: number): ProjectedOrbitPoint {
        let point = this.orbitPathPointPool[index];
        if (!point) {
            point = { x: 0, y: 0, timestamp: 0 };
            this.orbitPathPointPool[index] = point;
        }
        return point;
    }

    /**
     * Returns observer projector.
     */
    private getObserverProjector(observer: GPSCoordinates): TopocentricProjector {
        if (
            !this.observerProjector ||
            this.observerProjectorLatitude !== observer[0] ||
            this.observerProjectorLongitude !== observer[1]
        ) {
            this.observerProjector = createTopocentricProjector(observer);
            this.observerProjectorLatitude = observer[0];
            this.observerProjectorLongitude = observer[1];
        }
        return this.observerProjector;
    }

    /**
     * Returns orbit cache.
     */
    private getOrbitCache(orbit: SatelliteOrbit): OrbitCache | null {
        if (this.orbitCache?.orbit === orbit) return this.orbitCache;
        const sampleCount = Math.floor(orbit.positions.length / SATELLITE_ORBIT_POSITION_STRIDE);
        if (sampleCount < 2 || orbit.durationMs <= 0) {
            this.orbitCache = null;
            return null;
        }

        const positions: ({ x: number; y: number; z: number } | null)[] = [];
        for (let sample = 0; sample < sampleCount; sample += 1) {
            const offset = sample * SATELLITE_ORBIT_POSITION_STRIDE;
            const timestamp = orbit.sampleTime + (orbit.durationMs * sample) / (sampleCount - 1);
            positions.push(
                eciToEarthFixedGlobe(
                    orbit.positions[offset],
                    orbit.positions[offset + 1],
                    orbit.positions[offset + 2],
                    timestamp
                )
            );
        }
        this.orbitCache = { orbit, positions };
        return this.orbitCache;
    }

    /**
     * Finds marker at.
     */
    private findMarkerAt(event: MouseEvent | PointerEvent): PlotMarker | null {
        const bounds = this.canvas().nativeElement.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;
        return this.findMarkerAtPoint(x, y);
    }

    /**
     * Finds marker at point.
     */
    private findMarkerAtPoint(x: number, y: number, emphasizedOnly = false): PlotMarker | null {
        let closest: PlotMarker | null = null;
        let closestDistanceSquared = HIT_RADIUS * HIT_RADIUS;
        const selectedCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
        for (let index = this.hitTargets.length - 1; index >= 0; index -= 1) {
            const marker = this.hitTargets[index];
            if (
                emphasizedOnly &&
                selectedCatalogIndex !== null &&
                marker.catalogIndex !== selectedCatalogIndex
            ) {
                continue;
            }
            if (!marker.active && marker.catalogIndex !== selectedCatalogIndex) continue;
            const deltaX = marker.x - x;
            const deltaY = marker.y - y;
            const distanceSquared = deltaX * deltaX + deltaY * deltaY;
            if (distanceSquared <= closestDistanceSquared) {
                closest = marker;
                closestDistanceSquared = distanceSquared;
            }
        }
        return closest;
    }

    /**
     * Updates hovered marker.
     */
    private updateHoveredMarker(checkWhenUnhovered = false): void {
        if (this.pointerClientX === null || this.pointerClientY === null) {
            this.hoveredMarker.set(null);
            return;
        }
        if (!checkWhenUnhovered && !this.hoveredMarker()) return;

        const canvasBounds = this.canvas().nativeElement.getBoundingClientRect();
        const marker = this.findMarkerAtPoint(
            this.pointerClientX - canvasBounds.left,
            this.pointerClientY - canvasBounds.top,
            true
        );
        this.canvas().nativeElement.style.cursor = marker ? "pointer" : "grab";
        if (!marker) {
            this.hoveredMarker.set(null);
            return;
        }

        const hostBounds = this.host.nativeElement.getBoundingClientRect();
        const coordinates = topocentricToPolar(marker);
        const tooltipX = this.pointerClientX - hostBounds.left + 12;
        const tooltipY = this.pointerClientY - hostBounds.top + 12;
        const currentHover = this.hoveredMarker();
        if (
            currentHover?.catalogIndex === marker.catalogIndex &&
            currentHover.satellite.name === marker.satellite.name &&
            Math.round(currentHover.azimuthDegrees * 10) ===
                Math.round(coordinates.azimuthDegrees * 10) &&
            Math.round(currentHover.elevationDegrees * 10) ===
                Math.round(coordinates.elevationDegrees * 10) &&
            currentHover.tooltipX === tooltipX &&
            currentHover.tooltipY === tooltipY
        ) {
            return;
        }
        this.hoveredMarker.set({
            ...marker,
            ...coordinates,
            tooltipX,
            tooltipY
        });
    }

    /**
     * Sets visible satellite count.
     */
    private setVisibleSatelliteCount(count: number): void {
        if (this.visibleSatelliteCount() !== count) this.visibleSatelliteCount.set(count);
    }
}

/**
 * Returns elevation label right edge.
 */
function getElevationLabelRightEdge(
    circleRadius: number,
    circleLineWidth: number,
    verticalOffset: number
): number {
    const availableRadius = Math.max(0, circleRadius - circleLineWidth / 2);
    return Math.sqrt(Math.max(0, availableRadius ** 2 - verticalOffset ** 2));
}

/**
 * Returns elevation label left edge.
 */
function getElevationLabelLeftEdge(
    circleRadius: number,
    circleLineWidth: number,
    verticalOffset: number
): number {
    const availableRadius = circleRadius + circleLineWidth / 2;
    return Math.sqrt(Math.max(0, availableRadius ** 2 - verticalOffset ** 2));
}

/**
 * Returns outside circle label radius.
 */
function getOutsideCircleLabelRadius(
    circleRadius: number,
    directionX: number,
    directionY: number,
    boxWidth: number,
    boxHeight: number,
    circleLineWidth: number,
    gap: number
): number {
    const halfWidth = boxWidth / 2;
    const halfHeight = boxHeight / 2;
    /**
     * Returns the distance from a point to the polar plot bounds.
     */
    const distanceToBox = (radius: number): number =>
        Math.hypot(
            Math.max(0, Math.abs(directionX * radius) - halfWidth),
            Math.max(0, Math.abs(directionY * radius) - halfHeight)
        );

    let innerRadius = circleRadius;
    let outerRadius =
        circleRadius +
        circleLineWidth / 2 +
        Math.abs(directionX) * halfWidth +
        Math.abs(directionY) * halfHeight +
        gap;
    const requiredDistance = circleRadius + circleLineWidth / 2 + gap;
    while (distanceToBox(outerRadius) < requiredDistance) {
        outerRadius = circleRadius + (outerRadius - circleRadius) * 2;
    }
    for (let iteration = 0; iteration < 24; iteration += 1) {
        const radius = (innerRadius + outerRadius) / 2;
        if (distanceToBox(radius) < requiredDistance) {
            innerRadius = radius;
        } else {
            outerRadius = radius;
        }
    }

    return outerRadius;
}

/**
 * Returns circle clearance.
 */
function getCircleClearance(lineWidth: number, circleLineWidth: number): number {
    return GRID_CIRCLE_GAP + (lineWidth + circleLineWidth) / 2;
}

/**
 * Draws line with circle gaps.
 */
function drawLineWithCircleGaps(
    context: CanvasRenderingContext2D,
    centerX: number,
    centerY: number,
    directionX: number,
    directionY: number,
    startDistance: number,
    endDistance: number,
    circles: readonly { radius: number; lineWidth: number }[],
    lineWidth: number
): void {
    if (endDistance <= startDistance) return;

    const intersections = circles.flatMap((circle) => {
        const clearance = getCircleClearance(lineWidth, circle.lineWidth);
        return [-circle.radius, circle.radius].map((distance) => ({
            start: distance - clearance,
            end: distance + clearance
        }));
    });
    intersections.sort((first, second) => first.start - second.start);

    context.beginPath();
    context.lineWidth = lineWidth;
    let segmentStart = startDistance;
    for (const intersection of intersections) {
        if (intersection.end <= segmentStart || intersection.start >= endDistance) continue;
        if (intersection.start > segmentStart) {
            context.moveTo(
                centerX + directionX * segmentStart,
                centerY + directionY * segmentStart
            );
            context.lineTo(
                centerX + directionX * Math.min(intersection.start, endDistance),
                centerY + directionY * Math.min(intersection.start, endDistance)
            );
        }
        segmentStart = Math.max(segmentStart, intersection.end);
        if (segmentStart >= endDistance) break;
    }

    if (segmentStart < endDistance) {
        context.moveTo(centerX + directionX * segmentStart, centerY + directionY * segmentStart);
        context.lineTo(centerX + directionX * endDistance, centerY + directionY * endDistance);
    }
    context.stroke();
}

/**
 * Returns ray exit distance.
 * @param width - Width used by this operation.
 * @param height - Height used by this operation.
 */
function getRayExitDistance(
    centerX: number,
    centerY: number,
    directionX: number,
    directionY: number,
    width: number,
    height: number
): number {
    const intersections: number[] = [];
    /**
     * Checks whether a point falls within the polar plot bounds.
     */
    const isWithin = (value: number, limit: number): boolean => value >= 0 && value <= limit;

    if (directionX !== 0) {
        for (const edgeX of [0, width]) {
            const distance = (edgeX - centerX) / directionX;
            const edgeY = centerY + directionY * distance;
            if (distance > 0 && isWithin(edgeY, height)) intersections.push(distance);
        }
    }
    if (directionY !== 0) {
        for (const edgeY of [0, height]) {
            const distance = (edgeY - centerY) / directionY;
            const edgeX = centerX + directionX * distance;
            if (distance > 0 && isWithin(edgeX, width)) intersections.push(distance);
        }
    }

    if (intersections.length === 0) return 0;
    const centerIsVisible = isWithin(centerX, width) && isWithin(centerY, height);
    return centerIsVisible ? Math.min(...intersections) : Math.max(...intersections);
}

/**
 * Returns the compass label for the supplied bearing.
 */
function compassLabel(azimuth: number): string {
    switch (azimuth) {
        case 0:
            return "N";
        case 45:
            return "NE";
        case 90:
            return "E";
        case 135:
            return "SE";
        case 180:
            return "S";
        case 225:
            return "SW";
        case 270:
            return "W";
        case 315:
            return "NW";
        default:
            return `${azimuth}°`;
    }
}

/**
 * Projects the packed ECF samples directly. Their short interval makes linear Cartesian
 * interpolation sub-pixel accurate here and avoids the per-marker slerp math used by the map.
 */
function interpolatePolarGlobePosition(
    positions: Float32Array,
    offset: number,
    progress: number,
    result: { x: number; y: number; z: number }
): { x: number; y: number; z: number } {
    if (progress > 1) {
        return interpolateSatelliteGlobePosition(positions, offset, progress, result);
    }

    const lastSample = SATELLITE_POSITION_SAMPLE_COUNT - 1;
    const sampleProgress = progress * lastSample;
    const segment = Math.min(Math.floor(sampleProgress), lastSample - 1);
    const segmentProgress = sampleProgress - segment;
    const startOffset = offset + segment * SATELLITE_POSITION_SAMPLE_STRIDE;
    const endOffset = startOffset + SATELLITE_POSITION_SAMPLE_STRIDE;
    const startX = positions[startOffset];
    const startY = positions[startOffset + 1];
    const startZ = positions[startOffset + 2];
    const endX = positions[endOffset];
    const endY = positions[endOffset + 1];
    const endZ = positions[endOffset + 2];

    result.x = startX + (endX - startX) * segmentProgress;
    result.y = startY + (endY - startY) * segmentProgress;
    result.z = startZ + (endZ - startZ) * segmentProgress;
    return result;
}
