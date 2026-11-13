import type { LineArtFrame } from "@satview/line-art";
import { OrbitCamera } from "./orbit-camera";
import { BASE_ORTHOGRAPHIC_HALF_HEIGHT } from "./camera-projection";

/** Adapts the satellite viewer's camera into the framework-independent effect frame. */
export function createLineArtFrame(
    camera: OrbitCamera,
    modelCenter: Float32Array,
    modelScale: number,
    viewportWidth: number,
    viewportHeight: number,
    pixelRatio: number,
    depthTexture: WebGLTexture
): LineArtFrame {
    const aspect = viewportWidth / viewportHeight;
    const rotation = multiplyMat3(rotationX(-camera.pitch), rotationY(-camera.yaw));
    const modelView = new Float32Array(16);
    for (let column = 0; column < 3; column++) {
        for (let row = 0; row < 3; row++) {
            modelView[column * 4 + row] = (rotation[column * 3 + row] ?? 0) * modelScale;
        }
    }
    modelView[12] =
        -modelScale *
        ((rotation[0] ?? 0) * (modelCenter[0] ?? 0) +
            (rotation[3] ?? 0) * (modelCenter[1] ?? 0) +
            (rotation[6] ?? 0) * (modelCenter[2] ?? 0));
    modelView[13] =
        -modelScale *
        ((rotation[1] ?? 0) * (modelCenter[0] ?? 0) +
            (rotation[4] ?? 0) * (modelCenter[1] ?? 0) +
            (rotation[7] ?? 0) * (modelCenter[2] ?? 0));
    modelView[14] =
        -modelScale *
            ((rotation[2] ?? 0) * (modelCenter[0] ?? 0) +
                (rotation[5] ?? 0) * (modelCenter[1] ?? 0) +
                (rotation[8] ?? 0) * (modelCenter[2] ?? 0)) -
        camera.distance;
    modelView[15] = 1;

    const fit = Math.min(aspect, 1);
    const halfHeight = BASE_ORTHOGRAPHIC_HALF_HEIGHT * camera.zoom;
    const nearPlane = 0.01;
    const farPlane = 100;
    const projection = new Float32Array(16);
    projection[0] = fit / (halfHeight * aspect);
    projection[5] = fit / halfHeight;
    projection[10] = -2 / (farPlane - nearPlane);
    projection[14] = -(farPlane + nearPlane) / (farPlane - nearPlane);
    projection[15] = 1;

    return {
        clipFromModel: multiplyMat4(projection, modelView),
        normalFromModel: rotation,
        viewportWidth,
        viewportHeight,
        pixelRatio,
        depthTexture
    };
}

function rotationX(angle: number): Float32Array {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return new Float32Array([1, 0, 0, 0, cosine, sine, 0, -sine, cosine]);
}

function rotationY(angle: number): Float32Array {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return new Float32Array([cosine, 0, -sine, 0, 1, 0, sine, 0, cosine]);
}

function multiplyMat3(a: Float32Array, b: Float32Array): Float32Array {
    const result = new Float32Array(9);
    for (let column = 0; column < 3; column++) {
        for (let row = 0; row < 3; row++) {
            result[column * 3 + row] =
                (a[row] ?? 0) * (b[column * 3] ?? 0) +
                (a[3 + row] ?? 0) * (b[column * 3 + 1] ?? 0) +
                (a[6 + row] ?? 0) * (b[column * 3 + 2] ?? 0);
        }
    }
    return result;
}

function multiplyMat4(a: Float32Array, b: Float32Array): Float32Array {
    const result = new Float32Array(16);
    for (let column = 0; column < 4; column++) {
        for (let row = 0; row < 4; row++) {
            result[column * 4 + row] =
                (a[row] ?? 0) * (b[column * 4] ?? 0) +
                (a[4 + row] ?? 0) * (b[column * 4 + 1] ?? 0) +
                (a[8 + row] ?? 0) * (b[column * 4 + 2] ?? 0) +
                (a[12 + row] ?? 0) * (b[column * 4 + 3] ?? 0);
        }
    }
    return result;
}
