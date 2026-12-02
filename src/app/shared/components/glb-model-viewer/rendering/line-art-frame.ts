import type { LineArtFrame } from "@satview/line-art";
import { OrbitCamera } from "./orbit-camera";
import { BASE_ORTHOGRAPHIC_HALF_HEIGHT } from "./camera-projection";

/**
 * Reusable transform buffers owned by one model renderer.
 */
export interface LineArtFrameScratch {
    rotationX: Float32Array;
    rotationY: Float32Array;
    normalFromModel: Float32Array;
    modelView: Float32Array;
    projection: Float32Array;
    clipFromModel: Float32Array;
}

/**
 * Creates line art frame scratch.
 */
export function createLineArtFrameScratch(): LineArtFrameScratch {
    return {
        rotationX: new Float32Array(9),
        rotationY: new Float32Array(9),
        normalFromModel: new Float32Array(9),
        modelView: new Float32Array(16),
        projection: new Float32Array(16),
        clipFromModel: new Float32Array(16)
    };
}

/**
 * Adapts the satellite viewer's camera into the framework-independent effect frame.
 */
export function createLineArtFrame(
    camera: OrbitCamera,
    modelCenter: Float32Array,
    modelScale: number,
    viewportWidth: number,
    viewportHeight: number,
    pixelRatio: number,
    depthTexture: WebGLTexture,
    scratch: LineArtFrameScratch
): LineArtFrame {
    const aspect = viewportWidth / viewportHeight;
    if (modelCenter.length !== 3) throw new RangeError("The model center must have 3 values.");
    rotationX(-camera.pitch, scratch.rotationX);
    rotationY(-camera.yaw, scratch.rotationY);
    multiplyMat3(scratch.rotationX, scratch.rotationY, scratch.normalFromModel);

    const rotation = scratch.normalFromModel;
    const modelView = scratch.modelView;
    for (let column = 0; column < 3; column++) {
        for (let row = 0; row < 3; row++) {
            modelView[column * 4 + row] = rotation[column * 3 + row]! * modelScale;
        }
    }
    modelView[12] =
        -modelScale *
        (rotation[0]! * modelCenter[0]! +
            rotation[3]! * modelCenter[1]! +
            rotation[6]! * modelCenter[2]!);
    modelView[13] =
        -modelScale *
        (rotation[1]! * modelCenter[0]! +
            rotation[4]! * modelCenter[1]! +
            rotation[7]! * modelCenter[2]!);
    modelView[14] =
        -modelScale *
            (rotation[2]! * modelCenter[0]! +
                rotation[5]! * modelCenter[1]! +
                rotation[8]! * modelCenter[2]!) -
        camera.distance;
    modelView[15] = 1;

    const fit = Math.min(aspect, 1);
    const halfHeight = BASE_ORTHOGRAPHIC_HALF_HEIGHT * camera.zoom;
    const nearPlane = 0.01;
    const farPlane = 100;
    const projection = scratch.projection;
    projection[0] = fit / (halfHeight * aspect);
    projection[5] = fit / halfHeight;
    projection[10] = -2 / (farPlane - nearPlane);
    projection[14] = -(farPlane + nearPlane) / (farPlane - nearPlane);
    projection[15] = 1;

    multiplyMat4(projection, modelView, scratch.clipFromModel);
    return {
        clipFromModel: scratch.clipFromModel,
        normalFromModel: rotation,
        viewportWidth,
        viewportHeight,
        pixelRatio,
        depthTexture
    };
}

/**
 * Returns the rotation around the x axis.
 */
function rotationX(angle: number, result: Float32Array): void {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    result[0] = 1;
    result[1] = 0;
    result[2] = 0;
    result[3] = 0;
    result[4] = cosine;
    result[5] = sine;
    result[6] = 0;
    result[7] = -sine;
    result[8] = cosine;
}

/**
 * Returns the rotation around the y axis.
 */
function rotationY(angle: number, result: Float32Array): void {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    result[0] = cosine;
    result[1] = 0;
    result[2] = -sine;
    result[3] = 0;
    result[4] = 1;
    result[5] = 0;
    result[6] = sine;
    result[7] = 0;
    result[8] = cosine;
}

/**
 * Multiplies two 3 by 3 matrices and writes the result to the output array.
 */
function multiplyMat3(a: Float32Array, b: Float32Array, result: Float32Array): void {
    for (let column = 0; column < 3; column++) {
        for (let row = 0; row < 3; row++) {
            result[column * 3 + row] =
                a[row]! * b[column * 3]! +
                a[3 + row]! * b[column * 3 + 1]! +
                a[6 + row]! * b[column * 3 + 2]!;
        }
    }
}

/**
 * Multiplies two 4 by 4 matrices and writes the result to the output array.
 */
function multiplyMat4(a: Float32Array, b: Float32Array, result: Float32Array): void {
    for (let column = 0; column < 4; column++) {
        for (let row = 0; row < 4; row++) {
            result[column * 4 + row] =
                a[row]! * b[column * 4]! +
                a[4 + row]! * b[column * 4 + 1]! +
                a[8 + row]! * b[column * 4 + 2]! +
                a[12 + row]! * b[column * 4 + 3]!;
        }
    }
}
