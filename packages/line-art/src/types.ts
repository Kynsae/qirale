/**
 * Indexed triangle mesh data in model-local coordinates.
 */
export interface LineArtMesh {
    positions: Float32Array;
    indices: Uint16Array | Uint32Array;
}

/**
 * Defines the line art color type.
 */
export type LineArtColor = readonly [red: number, green: number, blue: number];

/**
 * Runtime style and edge-selection settings for a line-art effect.
 */
export interface LineArtOptions {
    /**
     * Draw a crease when its adjacent face-normal angle is at least this value.
     */
    creaseThresholdDegrees: number;
    /**
     * Normalized RGB line color.
     */
    color: LineArtColor;
    /**
     * Stroke width in CSS pixels.
     */
    lineWidth: number;
    /**
     * Opacity for strokes that are not occluded by the scene depth.
     */
    visibleOpacity: number;
    /**
     * Opacity for model strokes behind geometry.
     */
    occludedOpacity: number;
}

/**
 * Defines the line art options update type.
 */
export type LineArtOptionsUpdate = Partial<LineArtOptions>;

/**
 * Controls whether a render call restores the WebGL state it changes.
 */
export interface LineArtRenderOptions {
    /**
     * Defaults to true. Set false when the host owns and manages the WebGL context state.
     */
    preserveState?: boolean;
    /** Write premultiplied strokes with maximum coverage into a cleared transparent target. */
    maxCoverage?: boolean;
    /** Progressively reveal strokes from minY to maxY in model-local coordinates. */
    reveal?: { minY: number; maxY: number; progress: number };
}

/**
 * Per-frame transforms and host-owned depth data needed to render the effect.
 */
export interface LineArtFrame {
    /**
     * Column-major projection * view * model matrix (16 floats).
     */
    clipFromModel: Float32Array;
    /**
     * Column-major inverse-transpose model-view normal matrix (9 floats).
     */
    normalFromModel: Float32Array;
    /**
     * Active drawing buffer size in physical pixels.
     */
    viewportWidth: number;
    viewportHeight: number;
    /**
     * Device-pixel ratio used to convert the CSS-pixel stroke width.
     */
    pixelRatio: number;
    /**
     * Host-owned depth texture for this frame and viewport.
     */
    depthTexture: WebGLTexture;
}
