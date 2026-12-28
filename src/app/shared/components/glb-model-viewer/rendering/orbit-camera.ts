import { CAMERA_DISTANCE } from "./camera-projection";

const MIN_ZOOM = 0.55;
const MAX_ZOOM = 3.5;
const SMOOTHING_RATE = 17;
const RESET_SMOOTHING_RATE = 6;
const FOCUS_SMOOTHING_RATE = 3.5;
const MAX_ELEVATION_RADIANS = (30 * Math.PI) / 180;
const DEFAULT_YAW = 0;
const DEFAULT_PITCH = -0.4;
const SETTLED_EPSILON = 0.0001;

/**
 * Stores a Y-up orbit camera with unrestricted azimuth and limited elevation.
 */
export class OrbitCamera {
    private yawValue = DEFAULT_YAW;
    private pitchValue = DEFAULT_PITCH;
    private zoomValue = 1;
    private targetYaw = this.yawValue;
    private targetPitch = this.pitchValue;
    private targetZoom = this.zoomValue;
    private readonly centerValue = new Float32Array(3);
    private readonly targetCenter = new Float32Array(3);
    private readonly homeCenter = new Float32Array(3);
    private isResetting = false;

    /**
     * Returns the camera yaw angle.
     */
    public get yaw(): number {
        return this.yawValue;
    }

    /**
     * Returns the camera pitch angle.
     */
    public get pitch(): number {
        return this.pitchValue;
    }

    /**
     * Changes the camera zoom around the pointer position.
     */
    public get zoom(): number {
        return this.zoomValue;
    }

    /**
     * Returns the distance between the supplied points.
     */
    public get distance(): number {
        return CAMERA_DISTANCE;
    }

    /**
     * Returns the current camera center.
     */
    public get center(): Float32Array {
        return this.centerValue;
    }

    /**
     * Checks whether the camera has finished moving.
     */
    public get isSettled(): boolean {
        return (
            Math.abs(angleDifference(this.yawValue, this.targetYaw)) <= SETTLED_EPSILON &&
            Math.abs(this.pitchValue - this.targetPitch) <= SETTLED_EPSILON &&
            Math.abs(this.zoomValue - this.targetZoom) <= SETTLED_EPSILON &&
            Math.abs(this.centerValue[0]! - this.targetCenter[0]!) <= SETTLED_EPSILON &&
            Math.abs(this.centerValue[1]! - this.targetCenter[1]!) <= SETTLED_EPSILON &&
            Math.abs(this.centerValue[2]! - this.targetCenter[2]!) <= SETTLED_EPSILON
        );
    }

    /**
     * Sets home center.
     */
    public setHomeCenter(center: [number, number, number]): void {
        this.homeCenter.set(center);
        this.centerValue.set(center);
        this.targetCenter.set(center);
    }

    /**
     * Rotates the model camera from the pointer movement.
     */
    public rotate(deltaYaw: number, deltaPitch: number): void {
        if (deltaYaw !== 0 || deltaPitch !== 0) this.isResetting = false;
        this.targetYaw = wrapAngle(this.targetYaw + deltaYaw);
        this.targetPitch = Math.max(
            -MAX_ELEVATION_RADIANS,
            Math.min(MAX_ELEVATION_RADIANS, this.targetPitch + deltaPitch)
        );
    }

    /**
     * Changes the zoom for by.
     */
    public zoomBy(factor: number): void {
        if (!Number.isFinite(factor) || factor <= 0) return;
        if (factor !== 1) this.isResetting = false;
        this.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.targetZoom * factor));
    }

    /**
     * Focuses on.
     */
    public focusOn(center: [number, number, number]): void {
        this.isResetting = false;
        this.targetCenter.set(center);
    }

    /**
     * Resets the current state.
     */
    public reset(): void {
        this.isResetting = true;
        this.targetYaw = DEFAULT_YAW;
        this.targetPitch = DEFAULT_PITCH;
        this.targetZoom = 1;
        this.targetCenter.set(this.homeCenter);
    }

    /**
     * Advances the current pose toward its target using frame-rate independent easing.
     */
    public update(deltaSeconds: number): boolean {
        const smoothingRate = this.isResetting ? RESET_SMOOTHING_RATE : SMOOTHING_RATE;
        const alpha = 1 - Math.exp(-smoothingRate * Math.min(deltaSeconds, 0.05));
        const focusAlpha = 1 - Math.exp(-FOCUS_SMOOTHING_RATE * Math.min(deltaSeconds, 0.05));
        let changed = false;

        const yawDelta = angleDifference(this.yawValue, this.targetYaw);
        if (Math.abs(yawDelta) > SETTLED_EPSILON) {
            this.yawValue = wrapAngle(this.yawValue + yawDelta * alpha);
            changed = true;
            if (Math.abs(angleDifference(this.yawValue, this.targetYaw)) <= SETTLED_EPSILON) {
                this.yawValue = this.targetYaw;
            }
        }

        if (Math.abs(this.pitchValue - this.targetPitch) > SETTLED_EPSILON) {
            this.pitchValue += (this.targetPitch - this.pitchValue) * alpha;
            changed = true;
            if (Math.abs(this.pitchValue - this.targetPitch) <= SETTLED_EPSILON) {
                this.pitchValue = this.targetPitch;
            }
        }

        if (Math.abs(this.zoomValue - this.targetZoom) > SETTLED_EPSILON) {
            const currentLogZoom = Math.log(this.zoomValue);
            const targetLogZoom = Math.log(this.targetZoom);
            this.zoomValue = Math.exp(currentLogZoom + (targetLogZoom - currentLogZoom) * alpha);
            changed = true;
            if (Math.abs(this.zoomValue - this.targetZoom) <= SETTLED_EPSILON) {
                this.zoomValue = this.targetZoom;
            }
        }

        for (let axis = 0; axis < 3; axis++) {
            const current = this.centerValue[axis]!;
            const target = this.targetCenter[axis]!;
            if (Math.abs(current - target) <= SETTLED_EPSILON) continue;
            this.centerValue[axis] = current + (target - current) * focusAlpha;
            changed = true;
            if (Math.abs(this.centerValue[axis]! - target) <= SETTLED_EPSILON) {
                this.centerValue[axis] = target;
            }
        }

        if (this.isSettled) this.isResetting = false;
        return changed;
    }
}

/**
 * Returns the shortest angular difference between two angles.
 */
function angleDifference(from: number, to: number): number {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/**
 * Wraps an angle into the standard radian range.
 */
function wrapAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}
