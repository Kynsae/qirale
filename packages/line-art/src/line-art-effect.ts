import { buildEdgeGeometry, EDGE_INSTANCE_FLOATS, type EdgeGeometry } from "./edge-geometry.js";
import { LINE_ART_FRAGMENT_SHADER, LINE_ART_VERTEX_SHADER } from "./shaders.js";
import { captureWebGLState } from "./webgl-state.js";
import { DEFAULT_LINE_ART_OPTIONS, normalizeOptions } from "./options.js";
import type {
    LineArtFrame,
    LineArtMesh,
    LineArtOptions,
    LineArtOptionsUpdate,
    LineArtRenderOptions
} from "./types.js";

const BYTES_PER_FLOAT = Float32Array.BYTES_PER_ELEMENT;

/**
 * Describes the gpu edge mesh contract.
 */
interface GpuEdgeMesh {
    vertexArray: WebGLVertexArrayObject;
    buffer: WebGLBuffer;
    instanceCount: number;
}

/**
 * Describes the program locations contract.
 */
interface ProgramLocations {
    start: number;
    end: number;
    normalA: number;
    normalB: number;
    creaseAngle: number;
    boundary: number;
    clipFromModel: WebGLUniformLocation;
    normalFromModel: WebGLUniformLocation;
    viewport: WebGLUniformLocation;
    pixelRatio: WebGLUniformLocation;
    lineWidth: WebGLUniformLocation;
    creaseThreshold: WebGLUniformLocation;
    visibleOpacity: WebGLUniformLocation;
    occludedOpacity: WebGLUniformLocation;
    depthTexture: WebGLUniformLocation;
    color: WebGLUniformLocation;
    reveal: WebGLUniformLocation;
    maxCoverage: WebGLUniformLocation;
}

/**
 * A framework-independent WebGL2 mesh contour and crease effect.
 */
export class LineArtEffect {
    private readonly gpuMeshes: GpuEdgeMesh[] = [];
    private readonly program: WebGLProgram;
    private readonly locations: ProgramLocations;
    private options: LineArtOptions;
    private disposed = false;

    /**
     * Creates a new line art effect instance.
     * @param options - Options that configure this operation.
     */
    public constructor(
        private readonly gl: WebGL2RenderingContext,
        meshes: readonly LineArtMesh[],
        options: LineArtOptionsUpdate = {}
    ) {
        if (
            !gl ||
            typeof gl.isContextLost !== "function" ||
            typeof gl.drawArraysInstanced !== "function" ||
            typeof gl.createVertexArray !== "function"
        ) {
            throw new TypeError("A WebGL2 context with instanced drawing support is required.");
        }
        if (gl.isContextLost()) throw new Error("The WebGL2 context is lost.");
        if (!Array.isArray(meshes)) throw new TypeError("Meshes must be provided as an array.");
        if (meshes.length === 0) throw new RangeError("At least one mesh is required.");
        this.options = normalizeOptions(DEFAULT_LINE_ART_OPTIONS, options);

        const restoreState = captureWebGLState(gl);
        try {
            this.program = createProgram(gl, LINE_ART_VERTEX_SHADER, LINE_ART_FRAGMENT_SHADER);
            this.locations = getProgramLocations(gl, this.program);
            for (const mesh of meshes) {
                this.gpuMeshes.push(this.createGpuMesh(buildEdgeGeometry(mesh)));
            }
        } catch (error) {
            this.releaseResources();
            throw error;
        } finally {
            restoreState();
        }
    }

    /**
     * Updates only the supplied settings, preserving all other current values.
     */
    public setOptions(options: LineArtOptionsUpdate): void {
        this.assertActive();
        this.options = normalizeOptions(this.options, options);
    }

    /**
     * Draws strokes into the currently bound color target using the host's scene depth.
     */
    public render(frame: LineArtFrame, options?: LineArtRenderOptions): void {
        this.assertActive();
        if (options !== undefined && (!options || typeof options !== "object")) {
            throw new TypeError("Render options must be an object.");
        }
        if (options?.preserveState !== undefined && typeof options.preserveState !== "boolean") {
            throw new TypeError("preserveState must be a boolean.");
        }
        if (options?.maxCoverage !== undefined && typeof options.maxCoverage !== "boolean") {
            throw new TypeError("maxCoverage must be a boolean.");
        }
        const reveal = options?.reveal;
        if (
            reveal &&
            (!Number.isFinite(reveal.minY) ||
                !Number.isFinite(reveal.maxY) ||
                reveal.maxY < reveal.minY ||
                !Number.isFinite(reveal.progress) ||
                reveal.progress < 0 ||
                reveal.progress > 1)
        ) {
            throw new RangeError(
                "Reveal bounds must be finite and progress must be between 0 and 1."
            );
        }
        validateFrame(frame);
        const gl = this.gl;
        const restoreState = options?.preserveState === false ? undefined : captureWebGLState(gl);
        try {
            gl.viewport(0, 0, frame.viewportWidth, frame.viewportHeight);
            gl.useProgram(this.program);
            gl.uniformMatrix4fv(this.locations.clipFromModel, false, frame.clipFromModel);
            gl.uniformMatrix3fv(this.locations.normalFromModel, false, frame.normalFromModel);
            gl.uniform2f(this.locations.viewport, frame.viewportWidth, frame.viewportHeight);
            gl.uniform1f(this.locations.pixelRatio, frame.pixelRatio);
            gl.uniform1f(this.locations.lineWidth, this.options.lineWidth);
            gl.uniform1f(this.locations.creaseThreshold, this.options.creaseThresholdDegrees);
            gl.uniform1f(this.locations.visibleOpacity, this.options.visibleOpacity);
            gl.uniform1f(this.locations.occludedOpacity, this.options.occludedOpacity);
            gl.uniform1i(this.locations.maxCoverage, options?.maxCoverage ? 1 : 0);
            gl.uniform3f(
                this.locations.reveal,
                reveal?.minY ?? 0,
                reveal?.maxY ?? 1,
                reveal?.progress ?? 1
            );
            gl.uniform3f(
                this.locations.color,
                this.options.color[0],
                this.options.color[1],
                this.options.color[2]
            );
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, frame.depthTexture);
            gl.uniform1i(this.locations.depthTexture, 0);

            gl.disable(gl.DEPTH_TEST);
            gl.depthMask(false);
            gl.enable(gl.BLEND);
            gl.blendEquationSeparate(
                options?.maxCoverage ? gl.MAX : gl.FUNC_ADD,
                options?.maxCoverage ? gl.MAX : gl.FUNC_ADD
            );
            gl.blendFuncSeparate(
                gl.SRC_ALPHA,
                gl.ONE_MINUS_SRC_ALPHA,
                gl.ONE,
                gl.ONE_MINUS_SRC_ALPHA
            );

            for (const mesh of this.gpuMeshes) {
                gl.bindVertexArray(mesh.vertexArray);
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, mesh.instanceCount);
            }
        } finally {
            restoreState?.();
        }
    }

    /**
     * Releases resources owned by this effect. The context and depth texture remain caller-owned.
     */
    public dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.releaseResources();
    }

    /**
     * Creates gpu mesh.
     */
    private createGpuMesh(geometry: EdgeGeometry): GpuEdgeMesh {
        const gl = this.gl;
        const vertexArray = gl.createVertexArray();
        if (!vertexArray) throw new Error("Could not allocate line-art vertex data.");
        const buffer = gl.createBuffer();
        if (!buffer) {
            gl.deleteVertexArray(vertexArray);
            throw new Error("Could not allocate line-art geometry on the GPU.");
        }

        try {
            gl.bindVertexArray(vertexArray);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, geometry.instances, gl.STATIC_DRAW);
            this.bindInstanceAttribute(this.locations.start, 3, 0);
            this.bindInstanceAttribute(this.locations.end, 3, 3 * BYTES_PER_FLOAT);
            this.bindInstanceAttribute(this.locations.normalA, 3, 6 * BYTES_PER_FLOAT);
            this.bindInstanceAttribute(this.locations.normalB, 3, 9 * BYTES_PER_FLOAT);
            this.bindInstanceAttribute(this.locations.creaseAngle, 1, 12 * BYTES_PER_FLOAT);
            this.bindInstanceAttribute(this.locations.boundary, 1, 13 * BYTES_PER_FLOAT);
            gl.bindVertexArray(null);
            return { vertexArray, buffer, instanceCount: geometry.edgeCount };
        } catch (error) {
            gl.bindVertexArray(null);
            gl.deleteBuffer(buffer);
            gl.deleteVertexArray(vertexArray);
            throw error;
        }
    }

    /**
     * Binds an instanced vertex attribute to the active vertex array.
     */
    private bindInstanceAttribute(location: number, size: number, offset: number): void {
        const gl = this.gl;
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(
            location,
            size,
            gl.FLOAT,
            false,
            EDGE_INSTANCE_FLOATS * BYTES_PER_FLOAT,
            offset
        );
        gl.vertexAttribDivisor(location, 1);
    }

    /**
     * Releases resources.
     */
    private releaseResources(): void {
        for (const mesh of this.gpuMeshes) {
            this.gl.deleteBuffer(mesh.buffer);
            this.gl.deleteVertexArray(mesh.vertexArray);
        }
        this.gpuMeshes.length = 0;
        if (this.program) this.gl.deleteProgram(this.program);
    }

    /**
     * Throws an error if the task is no longer active.
     */
    private assertActive(): void {
        if (this.disposed) throw new Error("This line-art effect has been disposed.");
        if (this.gl.isContextLost()) throw new Error("The WebGL2 context is lost.");
    }
}

/**
 * Validates frame.
 */
function validateFrame(frame: LineArtFrame): void {
    if (!frame || typeof frame !== "object") throw new TypeError("A render frame is required.");
    if (!(frame.clipFromModel instanceof Float32Array) || frame.clipFromModel.length !== 16) {
        throw new RangeError("clipFromModel must contain 16 column-major matrix values.");
    }
    if (!(frame.normalFromModel instanceof Float32Array) || frame.normalFromModel.length !== 9) {
        throw new RangeError("normalFromModel must contain 9 column-major matrix values.");
    }
    for (const value of frame.clipFromModel) {
        if (!Number.isFinite(value))
            throw new RangeError("clipFromModel must contain finite values.");
    }
    for (const value of frame.normalFromModel) {
        if (!Number.isFinite(value))
            throw new RangeError("normalFromModel must contain finite values.");
    }
    if (!Number.isInteger(frame.viewportWidth) || frame.viewportWidth <= 0) {
        throw new RangeError("viewportWidth must be a positive integer.");
    }
    if (!Number.isInteger(frame.viewportHeight) || frame.viewportHeight <= 0) {
        throw new RangeError("viewportHeight must be a positive integer.");
    }
    if (!Number.isFinite(frame.pixelRatio) || frame.pixelRatio <= 0) {
        throw new RangeError("pixelRatio must be a positive finite number.");
    }
    if (!frame.depthTexture) throw new TypeError("A scene depth texture is required.");
}

/**
 * Returns program locations.
 */
function getProgramLocations(gl: WebGL2RenderingContext, program: WebGLProgram): ProgramLocations {
    return {
        start: requireAttribute(gl, program, "a_start"),
        end: requireAttribute(gl, program, "a_end"),
        normalA: requireAttribute(gl, program, "a_normalA"),
        normalB: requireAttribute(gl, program, "a_normalB"),
        creaseAngle: requireAttribute(gl, program, "a_creaseAngleDegrees"),
        boundary: requireAttribute(gl, program, "a_isBoundary"),
        clipFromModel: requireUniform(gl, program, "u_clipFromModel"),
        normalFromModel: requireUniform(gl, program, "u_normalFromModel"),
        viewport: requireUniform(gl, program, "u_viewport"),
        pixelRatio: requireUniform(gl, program, "u_pixelRatio"),
        lineWidth: requireUniform(gl, program, "u_lineWidth"),
        creaseThreshold: requireUniform(gl, program, "u_creaseThresholdDegrees"),
        visibleOpacity: requireUniform(gl, program, "u_visibleOpacity"),
        occludedOpacity: requireUniform(gl, program, "u_occludedOpacity"),
        depthTexture: requireUniform(gl, program, "u_depthTexture"),
        color: requireUniform(gl, program, "u_lineColor"),
        reveal: requireUniform(gl, program, "u_reveal"),
        maxCoverage: requireUniform(gl, program, "u_maxCoverage")
    };
}

/**
 * Returns a required shader attribute location or throws if it is missing.
 */
function requireAttribute(gl: WebGL2RenderingContext, program: WebGLProgram, name: string): number {
    const location = gl.getAttribLocation(program, name);
    if (location < 0) throw new Error(`The line-art shader is missing attribute ${name}.`);
    return location;
}

/**
 * Returns a required shader uniform location or throws if it is missing.
 */
function requireUniform(
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
    name: string
): WebGLUniformLocation {
    const location = gl.getUniformLocation(program, name);
    if (!location) throw new Error(`The line-art shader is missing uniform ${name}.`);
    return location;
}

/**
 * Creates program.
 */
function createProgram(
    gl: WebGL2RenderingContext,
    vertexSource: string,
    fragmentSource: string
): WebGLProgram {
    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    let fragmentShader: WebGLShader | undefined;
    let program: WebGLProgram | undefined;
    try {
        fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
        program = gl.createProgram() ?? undefined;
        if (!program) throw new Error("Could not allocate the line-art shader program.");
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) ?? "Unknown program link error.");
        }
        return program;
    } catch (error) {
        if (program) gl.deleteProgram(program);
        throw error instanceof Error
            ? new Error(`Could not create the line-art shader program: ${error.message}`)
            : new Error("Could not create the line-art shader program.");
    } finally {
        gl.deleteShader(vertexShader);
        if (fragmentShader) gl.deleteShader(fragmentShader);
    }
}

/**
 * Compiles a WebGL shader and reports compilation errors.
 * @param source - Source data to process.
 */
function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Could not allocate a line-art shader.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader) ?? "Unknown shader compilation error.";
        gl.deleteShader(shader);
        throw new Error(message);
    }
    return shader;
}
