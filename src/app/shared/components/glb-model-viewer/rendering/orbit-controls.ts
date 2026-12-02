import { OrbitCamera } from "./orbit-camera";

/**
 * Describes the pointer position contract.
 */
interface PointerPosition {
    x: number;
    y: number;
}

const ROTATION_PER_PIXEL = 0.008;
const WHEEL_ZOOM_SENSITIVITY = 0.001;
const INERTIA_FRICTION = 4.8;
const VELOCITY_RESPONSE = 16;
const MAX_DRAG_ROTATION_SPEED = 2.9;
const MAX_ROTATION_VELOCITY = 2.9;
const MAX_ZOOM_VELOCITY = 2.5;
const VELOCITY_EPSILON = 0.015;
const AUTO_ROTATION_SPEED = 0.06;
const DYNAMIC_FRAME_INTERVAL_MS = 1000 / 30;

/**
 * Converts pointer, wheel, and keyboard input into eased camera motion.
 */
export class OrbitControls {
    private readonly pointers = new Map<number, PointerPosition>();
    private previousPinchDistance = 0;
    private lastPointerTime = 0;
    private lastFrameTime = 0;
    private yawVelocity = 0;
    private pitchVelocity = 0;
    private zoomVelocity = 0;
    private animationFrame?: number;
    private forceNextFrame = true;
    private lastRenderedFrameTime = 0;
    private focusTransitionActive = false;
    private isDestroyed = false;

    /**
     * Handles visibility change events.
     */
    private readonly onVisibilityChange = (): void => {
        if (document.hidden) {
            if (this.animationFrame !== undefined) cancelAnimationFrame(this.animationFrame);
            this.animationFrame = undefined;
            return;
        }
        this.scheduleAnimation();
    };

    /**
     * Handles pointer down events.
     * @param event - Event that triggered this operation.
     */
    private readonly onPointerDown = (event: PointerEvent): void => {
        this.canvas.setPointerCapture(event.pointerId);
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        this.previousPinchDistance = this.pinchDistance();
        this.lastPointerTime = event.timeStamp;
        if (this.pointers.size === 1) {
            this.yawVelocity = 0;
            this.pitchVelocity = 0;
            this.zoomVelocity = 0;
        } else {
            this.yawVelocity = 0;
            this.pitchVelocity = 0;
        }
        event.preventDefault();
    };

    /**
     * Handles pointer move events.
     * @param event - Event that triggered this operation.
     */
    private readonly onPointerMove = (event: PointerEvent): void => {
        const previous = this.pointers.get(event.pointerId);
        if (!previous) return;

        const elapsed = this.elapsedSince(this.lastPointerTime, event.timeStamp);
        this.lastPointerTime = event.timeStamp;
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (this.pointers.size >= 2) {
            const nextDistance = this.pinchDistance();
            if (this.previousPinchDistance > 0 && nextDistance > 0) {
                const logZoomDelta = Math.log(this.previousPinchDistance / nextDistance);
                this.camera.zoomBy(Math.exp(logZoomDelta));
                this.zoomVelocity = this.blendVelocity(
                    this.zoomVelocity,
                    logZoomDelta / elapsed,
                    elapsed,
                    MAX_ZOOM_VELOCITY
                );
                this.scheduleAnimation();
            }
            this.previousPinchDistance = nextDistance;
        } else {
            const maxRotationDelta = MAX_DRAG_ROTATION_SPEED * elapsed;
            let deltaX = clamp(
                (event.clientX - previous.x) * ROTATION_PER_PIXEL,
                -maxRotationDelta,
                maxRotationDelta
            );
            let deltaY = clamp(
                (event.clientY - previous.y) * ROTATION_PER_PIXEL,
                -maxRotationDelta,
                maxRotationDelta
            );
            const rotationDeltaLength = Math.hypot(deltaX, deltaY);
            if (rotationDeltaLength > maxRotationDelta) {
                const scale = maxRotationDelta / rotationDeltaLength;
                deltaX *= scale;
                deltaY *= scale;
            }
            this.camera.rotate(-deltaX, -deltaY);
            this.yawVelocity = this.blendVelocity(
                this.yawVelocity,
                -deltaX / elapsed,
                elapsed,
                MAX_ROTATION_VELOCITY
            );
            this.pitchVelocity = this.blendVelocity(
                this.pitchVelocity,
                -deltaY / elapsed,
                elapsed,
                MAX_ROTATION_VELOCITY
            );
            const rotationVelocityLength = Math.hypot(this.yawVelocity, this.pitchVelocity);
            if (rotationVelocityLength > MAX_ROTATION_VELOCITY) {
                const scale = MAX_ROTATION_VELOCITY / rotationVelocityLength;
                this.yawVelocity *= scale;
                this.pitchVelocity *= scale;
            }
            this.scheduleAnimation();
        }
        event.preventDefault();
    };

    /**
     * Handles pointer end events.
     * @param event - Event that triggered this operation.
     */
    private readonly onPointerEnd = (event: PointerEvent): void => {
        this.pointers.delete(event.pointerId);
        this.previousPinchDistance = this.pinchDistance();
        this.lastPointerTime = event.timeStamp;
        if (this.pointers.size > 0) {
            this.yawVelocity = 0;
            this.pitchVelocity = 0;
            this.zoomVelocity = 0;
        }
        this.scheduleAnimation();
    };

    /**
     * Handles wheel events.
     * @param event - Event that triggered this operation.
     */
    private readonly onWheel = (event: WheelEvent): void => {
        const scale =
            event.deltaMode === WheelEvent.DOM_DELTA_LINE
                ? 16
                : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
                  ? this.canvas.clientHeight
                  : 1;
        const logZoomDelta = event.deltaY * scale * WHEEL_ZOOM_SENSITIVITY;
        this.camera.zoomBy(Math.exp(logZoomDelta));
        this.zoomVelocity = clamp(
            this.zoomVelocity + logZoomDelta * 2.1,
            -MAX_ZOOM_VELOCITY,
            MAX_ZOOM_VELOCITY
        );
        this.scheduleAnimation();
        event.preventDefault();
    };

    /**
     * Handles key down events.
     * @param event - Event that triggered this operation.
     */
    private readonly onKeyDown = (event: KeyboardEvent): void => {
        const step = 0.12;
        switch (event.key) {
            case "ArrowLeft":
                this.camera.rotate(step, 0);
                break;
            case "ArrowRight":
                this.camera.rotate(-step, 0);
                break;
            case "ArrowUp":
                this.camera.rotate(0, step);
                break;
            case "ArrowDown":
                this.camera.rotate(0, -step);
                break;
            case "+":
            case "=":
                this.camera.zoomBy(0.9);
                break;
            case "-":
                this.camera.zoomBy(1.1);
                break;
            default:
                return;
        }
        this.scheduleAnimation();
        event.preventDefault();
    };

    /**
     * Handles double click events.
     * @param event - Event that triggered this operation.
     */
    private readonly onDoubleClick = (event: MouseEvent): void => {
        event.preventDefault();
        this.yawVelocity = 0;
        this.pitchVelocity = 0;
        this.zoomVelocity = 0;
        this.focusTransitionActive = true;
        this.onDoubleClickModel(event.clientX, event.clientY);
        this.scheduleAnimation();
    };

    /**
     * Updates camera motion and renders the next frame when needed.
     * @param time - Time used by this operation.
     */
    private readonly animate = (time: number): void => {
        this.animationFrame = undefined;
        if (this.isDestroyed) return;

        const forceFrame = this.forceNextFrame;
        this.forceNextFrame = false;
        // Focus transitions use the same full frame rate as direct pointer interaction.
        const userAnimationActive =
            this.pointers.size > 0 || this.hasInertia || this.focusTransitionActive;
        if (
            !forceFrame &&
            !userAnimationActive &&
            time - this.lastRenderedFrameTime < DYNAMIC_FRAME_INTERVAL_MS
        ) {
            this.scheduleContinuousAnimation();
            return;
        }
        this.lastRenderedFrameTime = time;

        const elapsed = this.lastFrameTime === 0 ? 1 / 60 : (time - this.lastFrameTime) / 1000;
        const deltaSeconds = Math.min(Math.max(elapsed, 0), 0.05);
        this.lastFrameTime = time;

        if (this.pointers.size === 0 && deltaSeconds > 0) {
            if (this.hasInertia) {
                this.camera.rotate(
                    this.yawVelocity * deltaSeconds,
                    this.pitchVelocity * deltaSeconds
                );
                this.camera.zoomBy(Math.exp(this.zoomVelocity * deltaSeconds));
                const damping = Math.exp(-INERTIA_FRICTION * deltaSeconds);
                this.yawVelocity *= damping;
                this.pitchVelocity *= damping;
                this.zoomVelocity *= damping;
            }
            // Pause idle spin so the focus target can settle and restore the idle frame cap.
            if (!this.focusTransitionActive) {
                this.camera.rotate(AUTO_ROTATION_SPEED * deltaSeconds, 0);
            }
        }

        if (this.camera.update(deltaSeconds)) this.onChange();
        let focusTransitionFinished = false;
        if (this.focusTransitionActive && this.camera.isSettled) {
            this.focusTransitionActive = false;
            focusTransitionFinished = true;
        }
        if (
            !this.camera.isSettled ||
            (this.pointers.size === 0 && this.hasInertia) ||
            focusTransitionFinished
        ) {
            this.scheduleContinuousAnimation();
        } else {
            this.lastFrameTime = 0;
        }
    };

    /**
     * Creates a new orbit controls instance.
     * @param onChange - Callback invoked by this operation.
     * @param onDoubleClickModel - Callback invoked by this operation.
     */
    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly camera: OrbitCamera,
        private readonly onChange: () => void,
        private readonly onDoubleClickModel: (clientX: number, clientY: number) => void
    ) {
        canvas.addEventListener("pointerdown", this.onPointerDown);
        canvas.addEventListener("pointermove", this.onPointerMove);
        canvas.addEventListener("pointerup", this.onPointerEnd);
        canvas.addEventListener("pointercancel", this.onPointerEnd);
        canvas.addEventListener("lostpointercapture", this.onPointerEnd);
        canvas.addEventListener("wheel", this.onWheel, { passive: false });
        canvas.addEventListener("keydown", this.onKeyDown);
        canvas.addEventListener("dblclick", this.onDoubleClick);
        document.addEventListener("visibilitychange", this.onVisibilityChange);
        this.scheduleAnimation();
    }

    /**
     * Releases resources held by this object.
     */
    destroy(): void {
        this.isDestroyed = true;
        if (this.animationFrame !== undefined) cancelAnimationFrame(this.animationFrame);
        document.removeEventListener("visibilitychange", this.onVisibilityChange);
        this.canvas.removeEventListener("pointerdown", this.onPointerDown);
        this.canvas.removeEventListener("pointermove", this.onPointerMove);
        this.canvas.removeEventListener("pointerup", this.onPointerEnd);
        this.canvas.removeEventListener("pointercancel", this.onPointerEnd);
        this.canvas.removeEventListener("lostpointercapture", this.onPointerEnd);
        this.canvas.removeEventListener("wheel", this.onWheel);
        this.canvas.removeEventListener("keydown", this.onKeyDown);
        this.canvas.removeEventListener("dblclick", this.onDoubleClick);
        this.pointers.clear();
    }

    /**
     * Checks whether inertia is available.
     */
    private get hasInertia(): boolean {
        return (
            Math.abs(this.yawVelocity) > VELOCITY_EPSILON ||
            Math.abs(this.pitchVelocity) > VELOCITY_EPSILON ||
            Math.abs(this.zoomVelocity) > VELOCITY_EPSILON
        );
    }

    /**
     * Schedules animation.
     */
    private scheduleAnimation(): void {
        if (this.isDestroyed || document.hidden) return;
        this.forceNextFrame = true;
        this.scheduleContinuousAnimation();
    }

    /**
     * Schedules continuous animation.
     */
    private scheduleContinuousAnimation(): void {
        if (this.animationFrame !== undefined || this.isDestroyed || document.hidden) return;
        this.animationFrame = requestAnimationFrame(this.animate);
    }

    /**
     * Returns the elapsed time since the supplied timestamp.
     */
    private elapsedSince(previous: number, current: number): number {
        return Math.max(1 / 240, Math.min((current - previous) / 1000, 0.25));
    }

    /**
     * Smooths pointer velocity toward its latest measured value.
     */
    private blendVelocity(
        current: number,
        instant: number,
        elapsed: number,
        limit: number
    ): number {
        const blend = 1 - Math.exp(-VELOCITY_RESPONSE * elapsed);
        return clamp(current + (instant - current) * blend, -limit, limit);
    }

    /**
     * Returns the distance between the two touch points.
     */
    private pinchDistance(): number {
        const [first, second] = [...this.pointers.values()];
        if (!first || !second) return 0;
        return Math.hypot(first.x - second.x, first.y - second.y);
    }
}

/**
 * Clamps a value between its minimum and maximum bounds.
 * @param value - Value to use for this operation.
 */
function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(maximum, value));
}
