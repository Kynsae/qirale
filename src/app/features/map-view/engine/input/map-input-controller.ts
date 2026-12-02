/**
 * CONSTANTS
 */
const INERTIA_DECAY_TIME_MS = 300;
const MIN_INERTIA_SPEED = 0.015;
const MAX_INERTIA_SPEED = 2.5;
const CLICK_DRAG_THRESHOLD_CSS_PIXELS = 4;
const DOUBLE_CLICK_INTERVAL_MS = 500;
const DOUBLE_CLICK_DISTANCE_CSS_PIXELS = 8;

/**
 * Owns pointer, wheel, and inertial input for the map canvas.
 */
export class MapInputController {
    /**
     * POINTER AND INERTIA STATE
     */
    private dragPointerId: number | null = null;
    private lastPointerX = 0;
    private lastPointerY = 0;
    private pointerDownX = 0;
    private pointerDownY = 0;
    private pointerMoved = false;
    private lastPointerTime = 0;
    private pointerVelocityX = 0;
    private pointerVelocityY = 0;
    private inertiaVelocityX = 0;
    private inertiaVelocityY = 0;
    private inertiaLastTime = 0;
    private inertiaFrame = 0;
    private lastClickedSatellite: {
        catalogIndex: number;
        clientX: number;
        clientY: number;
        time: number;
    } | null = null;
    private isDestroyed = false;

    /**
     * EVENT HANDLERS
     */
    /**
     * Handles pointer down events.
     * @param event - Event that triggered this operation.
     */
    private readonly onPointerDown = (event: PointerEvent): void => {
        if (event.button !== 0 || this.dragPointerId !== null) return;
        this.stopInertia();
        this.dragPointerId = event.pointerId;
        this.lastPointerX = event.clientX;
        this.lastPointerY = event.clientY;
        this.pointerDownX = event.clientX;
        this.pointerDownY = event.clientY;
        this.pointerMoved = false;
        this.lastPointerTime = event.timeStamp;
        this.pointerVelocityX = 0;
        this.pointerVelocityY = 0;
        this.canvas.setPointerCapture(event.pointerId);
        event.preventDefault();
    };

    /**
     * Handles pointer move events.
     * @param event - Event that triggered this operation.
     */
    private readonly onPointerMove = (event: PointerEvent): void => {
        if (event.pointerId === this.dragPointerId) {
            if (
                !this.pointerMoved &&
                Math.hypot(event.clientX - this.pointerDownX, event.clientY - this.pointerDownY) >=
                    CLICK_DRAG_THRESHOLD_CSS_PIXELS
            ) {
                this.pointerMoved = true;
                this.onManualPanStart();
            }
            const deltaX = event.clientX - this.lastPointerX;
            const deltaY = event.clientY - this.lastPointerY;
            const elapsed = Math.max(event.timeStamp - this.lastPointerTime, 1);

            this.pointerVelocityX += deltaX / elapsed - this.pointerVelocityX;
            this.pointerVelocityY += deltaY / elapsed - this.pointerVelocityY;
            this.lastPointerX = event.clientX;
            this.lastPointerY = event.clientY;
            this.lastPointerTime = event.timeStamp;
            this.onPan(deltaX, deltaY);
        }

        this.onPointerHover(event.clientX, event.clientY);
    };

    /**
     * Handles pointer leave events.
     */
    private readonly onPointerLeave = (): void => this.onPointerHoverEnd();

    /**
     * Handles pointer end events.
     * @param event - Event that triggered this operation.
     */
    private readonly onPointerEnd = (event: PointerEvent): void => {
        const wasActivePointer = event.pointerId === this.dragPointerId;
        if (!wasActivePointer) return;

        const wasClick = wasActivePointer && event.type === "pointerup" && !this.pointerMoved;
        this.dragPointerId = null;

        if (wasClick) {
            const catalogIndex = this.onClick(event.clientX, event.clientY);
            const previousClick = this.lastClickedSatellite;
            const isDoubleClick =
                catalogIndex !== null &&
                previousClick?.catalogIndex === catalogIndex &&
                event.timeStamp - previousClick.time <= DOUBLE_CLICK_INTERVAL_MS &&
                Math.hypot(
                    event.clientX - previousClick.clientX,
                    event.clientY - previousClick.clientY
                ) <= DOUBLE_CLICK_DISTANCE_CSS_PIXELS;

            if (isDoubleClick) {
                this.lastClickedSatellite = null;
                this.onDoubleClick(catalogIndex);
            } else if (catalogIndex !== null) {
                this.lastClickedSatellite = {
                    catalogIndex,
                    clientX: event.clientX,
                    clientY: event.clientY,
                    time: event.timeStamp
                };
            } else {
                this.lastClickedSatellite = null;
            }
        } else {
            this.lastClickedSatellite = null;
        }

        // Ignore releases after the pointer has been idle for more than 200ms.
        if (event.timeStamp - this.lastPointerTime > 200) return;
        if (Math.abs(this.pointerVelocityX) > 0.1 || Math.abs(this.pointerVelocityY) > 0.1) {
            this.startInertia(this.pointerVelocityX, this.pointerVelocityY);
        }
    };

    /**
     * Handles wheel events.
     * @param event - Event that triggered this operation.
     */
    private readonly onWheel = (event: WheelEvent): void => {
        if (event.deltaY === 0) return;
        this.stopInertia();
        event.preventDefault();
        this.onZoom(
            Math.max(0.5, Math.min(2, Math.exp(-event.deltaY * 0.001))),
            event.clientX,
            event.clientY
        );
    };

    /**
     * DEPENDENCIES
     */
    /**
     * Creates a new map input controller instance.
     * @param onPan - Callback invoked by this operation.
     * @param onZoom - Callback invoked by this operation.
     * @param onPointerHover - Callback invoked by this operation.
     * @param onPointerHoverEnd - Callback invoked by this operation.
     * @param onClick - Callback invoked by this operation.
     * @param onDoubleClick - Callback invoked by this operation.
     * @param onManualPanStart - Callback invoked by this operation.
     */
    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly onPan: (deltaX: number, deltaY: number) => void,
        private readonly onZoom: (factor: number, clientX?: number, clientY?: number) => void,
        private readonly onPointerHover: (clientX: number, clientY: number) => void,
        private readonly onPointerHoverEnd: () => void,
        private readonly onClick: (clientX: number, clientY: number) => number | null,
        private readonly onDoubleClick: (catalogIndex: number) => void,
        private readonly onManualPanStart: () => void
    ) {
        this.canvas.addEventListener("pointerdown", this.onPointerDown);
        this.canvas.addEventListener("pointermove", this.onPointerMove);
        this.canvas.addEventListener("pointerleave", this.onPointerLeave);
        this.canvas.addEventListener("pointerup", this.onPointerEnd);
        this.canvas.addEventListener("pointercancel", this.onPointerEnd);
        this.canvas.addEventListener("lostpointercapture", this.onPointerEnd);
        this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    }

    /**
     * Stops inertia.
     */
    stopInertia(): void {
        if (this.inertiaFrame !== 0) cancelAnimationFrame(this.inertiaFrame);
        this.inertiaFrame = 0;
        this.inertiaVelocityX = 0;
        this.inertiaVelocityY = 0;
    }

    /**
     * Releases resources held by this object.
     */
    destroy(): void {
        this.isDestroyed = true;
        this.stopInertia();
        this.canvas.removeEventListener("pointerdown", this.onPointerDown);
        this.canvas.removeEventListener("pointermove", this.onPointerMove);
        this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
        this.canvas.removeEventListener("pointerup", this.onPointerEnd);
        this.canvas.removeEventListener("pointercancel", this.onPointerEnd);
        this.canvas.removeEventListener("lostpointercapture", this.onPointerEnd);
        this.canvas.removeEventListener("wheel", this.onWheel);
    }

    /**
     * Starts inertia.
     */
    private startInertia(velocityX: number, velocityY: number): void {
        const speed = Math.hypot(velocityX, velocityY);
        if (speed < MIN_INERTIA_SPEED) return;
        const speedScale = Math.min(1, MAX_INERTIA_SPEED / speed);
        this.inertiaVelocityX = velocityX * speedScale;
        this.inertiaVelocityY = velocityY * speedScale;
        this.inertiaLastTime = performance.now();
        this.inertiaFrame = requestAnimationFrame(this.stepInertia);
    }

    /**
     * Advances the camera by the current inertia velocity.
     * @param time - Time used by this operation.
     */
    private readonly stepInertia = (time: number): void => {
        this.inertiaFrame = 0;
        if (this.isDestroyed || this.dragPointerId !== null) return;

        const elapsed = time - this.inertiaLastTime;
        this.inertiaLastTime = time;
        if (elapsed > 100) {
            this.stopInertia();
            return;
        }

        const deltaTime = Math.max(0, Math.min(32, elapsed));
        this.onPan(this.inertiaVelocityX * deltaTime, this.inertiaVelocityY * deltaTime);
        const decay = Math.exp(-deltaTime / INERTIA_DECAY_TIME_MS);
        this.inertiaVelocityX *= decay;
        this.inertiaVelocityY *= decay;

        if (Math.hypot(this.inertiaVelocityX, this.inertiaVelocityY) < MIN_INERTIA_SPEED) return;
        this.inertiaFrame = requestAnimationFrame(this.stepInertia);
    };
}
