import type { MeshGeometry, MeshTexture } from "@qirale/glb-loader";
import { LineArtEffect, type LineArtMesh } from "@qirale/line-art";
import { OrbitCamera } from "./orbit-camera";
import type { ModelShaderSources } from "./model-shaders";
import { ModelDepthTarget } from "./model-depth-target";
import { BASE_ORTHOGRAPHIC_HALF_HEIGHT } from "./camera-projection";
import { createLineArtFrame, createLineArtFrameScratch } from "./line-art-frame";
import { createOrbitGuideSegments, createRearOrbitArcSegments } from "./orbit-guide-geometry";
import { OrbitGuideRenderer } from "./orbit-guide-renderer";
import { createProgram } from "./webgl-program";
import { StrokeTarget } from "./stroke-target";

const MAX_RENDER_PIXEL_RATIO = 1.5;
const GUIDE_SCREEN_VERTICAL_OFFSET_NDC = 0.06;
const GUIDE_RADIUS_NORMALIZED = 0.9;
const GUIDE_MIN_SCREEN_CENTER_Y = -0.7;
const MATERIAL_OPACITY_SCALE = 0.4;
const CREASE_THRESHOLD_DEGREES = 180;
const LINE_ART_RENDER_OPTIONS = { preserveState: false, maxCoverage: true } as const;
const REVEAL_DURATION_MS = 1900;

/**
 * Describes the gpu mesh contract.
 */
interface GpuMesh {
    positionBuffer: WebGLBuffer;
    indexBuffer: WebGLBuffer;
    texCoordBuffer: WebGLBuffer | undefined;
    baseColorTexture: WebGLTexture | undefined;
    materialColor: [number, number, number];
    surfaceOpacity: number;
    indexCount: number;
}

/**
 * Describes the model bounds contract.
 */
interface ModelBounds {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
}

/**
 * Defines the vector3 type.
 */
type Vector3 = [number, number, number];

/**
 * Owns WebGL resources and draws mesh geometry for the current camera state.
 */
export class WebGLModelRenderer {
    private readonly gl: WebGL2RenderingContext;
    private readonly program: WebGLProgram;
    private readonly meshes: GpuMesh[] = [];
    private readonly materialTextures = new Map<MeshTexture, WebGLTexture>();
    private readonly lineArtFrameScratch = createLineArtFrameScratch();
    private readonly resizeObserver?: ResizeObserver;
    private lineArt?: LineArtEffect;
    private orbitGuide?: OrbitGuideRenderer;
    private depthTarget?: ModelDepthTarget;
    private strokeTarget?: StrokeTarget;
    private readonly scale: number;
    private readonly revealBounds: { minY: number; maxY: number };
    private readonly texturesReady: Promise<void>;
    private revealProgress = 0;
    private revealFrame?: number;
    private readonly positionLocation: number;
    private readonly texCoordLocation: number;
    private readonly uniformMaterialColor: WebGLUniformLocation;
    private readonly uniformBaseColorTexture: WebGLUniformLocation;
    private readonly uniformHasBaseColorTexture: WebGLUniformLocation;
    private readonly uniformSurfaceOpacity: WebGLUniformLocation;
    private readonly uniformCenter: WebGLUniformLocation;
    private readonly uniformScale: WebGLUniformLocation;
    private readonly uniformYaw: WebGLUniformLocation;
    private readonly uniformPitch: WebGLUniformLocation;
    private readonly uniformDistance: WebGLUniformLocation;
    private readonly uniformAspect: WebGLUniformLocation;
    private readonly uniformZoom: WebGLUniformLocation;
    private readonly renderPixelRatio = Math.min(
        window.devicePixelRatio || 1,
        MAX_RENDER_PIXEL_RATIO
    );
    private isDestroyed = false;

    /**
     * Handles context lost events.
     * @param event - Event that triggered this operation.
     */
    private readonly onContextLost = (event: Event): void => {
        event.preventDefault();
        if (this.revealFrame !== undefined) cancelAnimationFrame(this.revealFrame);
        this.onError("The 3D model stopped because the WebGL2 context was lost.");
    };

    /**
     * Resizes the canvas drawing buffer to match its displayed size.
     */
    private resizeCanvasToDisplaySize(): boolean {
        const width = Math.max(1, Math.round(this.canvas.clientWidth * this.renderPixelRatio));
        const height = Math.max(1, Math.round(this.canvas.clientHeight * this.renderPixelRatio));
        if (this.canvas.width === width && this.canvas.height === height) return false;
        this.canvas.width = width;
        this.canvas.height = height;
        return true;
    }

    /**
     * Resizes the current view.
     */
    private readonly resize = (): void => {
        if (this.isDestroyed) return;
        if (!this.resizeCanvasToDisplaySize()) return;
        this.depthTarget?.resize(this.canvas.width, this.canvas.height);
        this.render();
    };

    /**
     * Creates a new web GL model renderer instance.
     * @param onError - Callback invoked by this operation.
     */
    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly geometry: MeshGeometry[],
        shaders: ModelShaderSources,
        private readonly camera: OrbitCamera,
        private readonly onError: (message: string) => void
    ) {
        if (typeof ResizeObserver === "undefined") {
            throw new Error("The model viewer requires ResizeObserver.");
        }
        if (geometry.length === 0) throw new Error("The GLB contains no triangle meshes.");
        const bounds = getBounds(geometry);
        this.revealBounds = { minY: bounds.minY, maxY: bounds.maxY };
        const center: Vector3 = [
            (bounds.minX + bounds.maxX) * 0.5,
            (bounds.minY + bounds.maxY) * 0.5,
            (bounds.minZ + bounds.maxZ) * 0.5
        ];
        camera.setHomeCenter(center);
        this.scale =
            1 /
            Math.max(
                Math.hypot(
                    bounds.maxX - bounds.minX,
                    bounds.maxY - bounds.minY,
                    bounds.maxZ - bounds.minZ
                ) * 0.5,
                0.001
            );

        const context = canvas.getContext("webgl2", {
            alpha: false,
            // The renderer resolves its multisampled scene before drawing the antialiased strokes.
            antialias: false,
            depth: true,
            stencil: false
        });
        if (!context) throw new Error("WebGL2 is unavailable in this browser.");
        this.gl = context;
        this.program = createProgram(
            context,
            shaders.modelVertex,
            shaders.modelFragment,
            "the model shader program"
        );
        try {
            this.positionLocation = this.requireAttribute("a_position");
            this.texCoordLocation = this.requireAttribute("a_texCoord");
            this.uniformCenter = this.requireUniform("u_center");
            this.uniformScale = this.requireUniform("u_scale");
            this.uniformYaw = this.requireUniform("u_yaw");
            this.uniformPitch = this.requireUniform("u_pitch");
            this.uniformDistance = this.requireUniform("u_distance");
            this.uniformAspect = this.requireUniform("u_aspect");
            this.uniformZoom = this.requireUniform("u_zoom");
            this.uniformMaterialColor = this.requireUniform("u_materialColor");
            this.uniformBaseColorTexture = this.requireUniform("u_baseColorTexture");
            this.uniformHasBaseColorTexture = this.requireUniform("u_hasBaseColorTexture");
            this.uniformSurfaceOpacity = this.requireUniform("u_surfaceOpacity");
            for (const mesh of geometry) this.meshes.push(this.createMesh(mesh));
            const lineArtMeshes: LineArtMesh[] = geometry.map((mesh) => {
                const positions = mesh.attributes["POSITION"];
                if (!positions || positions.itemSize !== 3) {
                    throw new Error("A decoded mesh is missing three-component positions.");
                }
                return { positions: positions.values, indices: mesh.indices };
            });
            this.lineArt = new LineArtEffect(context, lineArtMeshes, {
                creaseThresholdDegrees: CREASE_THRESHOLD_DEGREES
            });
            const guideRadius = GUIDE_RADIUS_NORMALIZED / this.scale;
            const guideBaseline = bounds.minY - (bounds.maxY - bounds.minY) * 0.005;
            const guideAnchor: Vector3 = [center[0], guideBaseline, center[2]];
            const aspect = canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 1;
            const fit = Math.min(aspect, 1);
            const guideScreenCenter: [number, number] = [
                0,
                Math.max(
                    GUIDE_MIN_SCREEN_CENTER_Y,
                    ((guideBaseline - center[1]) * Math.cos(camera.pitch) * this.scale * fit) /
                        (BASE_ORTHOGRAPHIC_HALF_HEIGHT * camera.zoom) +
                        GUIDE_SCREEN_VERTICAL_OFFSET_NDC
                )
            ];
            this.orbitGuide = new OrbitGuideRenderer(
                context,
                [
                    ...createOrbitGuideSegments(center[0], guideBaseline, center[2], guideRadius),
                    ...createRearOrbitArcSegments(
                        center[0],
                        guideBaseline,
                        center[2],
                        guideRadius * 0.75
                    )
                ],
                guideAnchor,
                guideScreenCenter,
                shaders.orbitGuideVertex,
                shaders.orbitGuideFragment
            );
            this.resizeCanvasToDisplaySize();
            this.depthTarget = new ModelDepthTarget(
                context,
                Math.max(1, canvas.width),
                Math.max(1, canvas.height)
            );
            this.strokeTarget = new StrokeTarget(context);
            this.resizeObserver = new ResizeObserver(this.resize);
            this.resizeObserver.observe(canvas);
        } catch (error) {
            this.destroy();
            throw error;
        }

        context.enable(context.DEPTH_TEST);
        context.disable(context.CULL_FACE);
        context.clearColor(0, 0, 0, 1);
        canvas.addEventListener("webglcontextlost", this.onContextLost);
        this.render();
        this.texturesReady = Promise.all(
            Array.from(this.materialTextures, ([image, texture]) =>
                this.uploadMaterialTexture(image, texture)
            )
        ).then(() => undefined);
    }

    /** Waits for textures before starting the model reveal. */
    async revealWhenReady(): Promise<void> {
        try {
            await this.texturesReady;
        } catch {
            throw new Error("A model base-color texture could not be displayed.");
        }
        if (this.isDestroyed) return;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            this.revealProgress = 1;
            this.render();
            return;
        }
        let start: number | undefined;
        const animate = (time: number): void => {
            if (this.isDestroyed || this.gl.isContextLost()) return;
            start ??= time;
            this.revealProgress = Math.min((time - start) / REVEAL_DURATION_MS, 1);
            this.render();
            if (this.revealProgress < 1) this.revealFrame = requestAnimationFrame(animate);
            else this.revealFrame = undefined;
        };
        this.revealFrame = requestAnimationFrame(animate);
    }

    /**
     * Renders the web GL model view.
     */
    render(): void {
        if (this.isDestroyed) return;
        if (!this.lineArt || !this.orbitGuide || !this.depthTarget || !this.strokeTarget) {
            throw new Error("The model renderer is missing a required render resource.");
        }
        const gl = this.gl;
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        this.depthTarget.begin(this.canvas.width, this.canvas.height);
        gl.enable(gl.DEPTH_TEST);
        gl.useProgram(this.program);
        gl.uniform3fv(this.uniformCenter, this.camera.center);
        gl.uniform1f(this.uniformScale, this.scale);
        gl.uniform1f(this.uniformYaw, this.camera.yaw);
        gl.uniform1f(this.uniformPitch, this.camera.pitch);
        gl.uniform1f(this.uniformDistance, this.camera.distance);
        gl.uniform1f(this.uniformAspect, this.canvas.width / this.canvas.height);
        gl.uniform1f(this.uniformZoom, this.camera.zoom);
        gl.uniform1i(this.uniformBaseColorTexture, 0);

        gl.disable(gl.BLEND);
        // Depth writes keep only the nearest visible face, preventing overdraw from changing color.
        for (const mesh of this.meshes) {
            if (mesh.surfaceOpacity > 0) this.drawMesh(mesh);
        }
        this.depthTarget.present();
        const viewportWidth = this.canvas.width;
        const viewportHeight = this.canvas.height;
        const pixelRatio = this.renderPixelRatio;
        this.strokeTarget.begin(viewportWidth, viewportHeight);
        this.lineArt.render(
            createLineArtFrame(
                this.camera,
                this.camera.center,
                this.scale,
                viewportWidth,
                viewportHeight,
                pixelRatio,
                this.depthTarget.depthTexture,
                this.lineArtFrameScratch
            ),
            {
                ...LINE_ART_RENDER_OPTIONS,
                reveal: { ...this.revealBounds, progress: this.revealProgress }
            }
        );
        this.strokeTarget.present();
        this.strokeTarget.begin(viewportWidth, viewportHeight);
        this.orbitGuide.render(
            this.camera,
            this.camera.center,
            this.scale,
            viewportWidth / viewportHeight,
            viewportWidth,
            viewportHeight,
            pixelRatio,
            this.depthTarget.depthTexture,
            this.surfaceReveal(),
            this.revealProgress
        );
        this.strokeTarget.present();
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    }

    /**
     * Finds the satellite nearest to the pointer position.
     */
    pick(clientX: number, clientY: number): Vector3 | undefined {
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return undefined;

        const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
        const aspect = rect.width / rect.height;
        const fit = Math.min(aspect, 1);
        const halfHeight = BASE_ORTHOGRAPHIC_HALF_HEIGHT * this.camera.zoom;
        const rayOriginView: Vector3 = [
            (ndcX * halfHeight * aspect) / fit,
            (ndcY * halfHeight) / fit,
            this.camera.distance
        ];
        const rayDirectionView: Vector3 = [0, 0, -1];
        const cameraOffset = inverseRotate(rayOriginView, this.camera.yaw, this.camera.pitch);
        const rayDirection = inverseRotate(
            rayDirectionView,
            this.camera.yaw,
            this.camera.pitch
        ).map((value) => value / this.scale) as Vector3;
        const rayOrigin: Vector3 = [
            this.camera.center[0]! + cameraOffset[0] / this.scale,
            this.camera.center[1]! + cameraOffset[1] / this.scale,
            this.camera.center[2]! + cameraOffset[2] / this.scale
        ];

        let closestDistance = Infinity;
        let closestPoint: Vector3 | undefined;
        for (const mesh of this.geometry) {
            const positions = mesh.attributes["POSITION"]!.values;
            for (let i = 0; i < mesh.indices.length; i += 3) {
                const indexA = mesh.indices[i]!;
                const indexB = mesh.indices[i + 1]!;
                const indexC = mesh.indices[i + 2]!;

                const point = intersectRayTriangle(
                    rayOrigin,
                    rayDirection,
                    positions,
                    indexA,
                    indexB,
                    indexC
                );
                if (!point || point.distance >= closestDistance) continue;
                closestDistance = point.distance;
                closestPoint = point.position;
            }
        }
        return closestPoint;
    }

    /**
     * Releases resources held by this object.
     */
    destroy(): void {
        if (this.isDestroyed) return;
        this.isDestroyed = true;
        if (this.revealFrame !== undefined) cancelAnimationFrame(this.revealFrame);
        this.resizeObserver?.disconnect();
        this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
        if (!this.gl.isContextLost()) {
            this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
            this.gl.colorMask(true, true, true, true);
            this.gl.clearColor(0, 0, 0, 1);
            this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        }
        this.lineArt?.dispose();
        this.orbitGuide?.destroy();
        this.depthTarget?.destroy();
        this.strokeTarget?.destroy();
        for (const mesh of this.meshes) {
            this.gl.deleteBuffer(mesh.positionBuffer);
            this.gl.deleteBuffer(mesh.indexBuffer);
            if (mesh.texCoordBuffer) this.gl.deleteBuffer(mesh.texCoordBuffer);
        }
        for (const texture of this.materialTextures.values()) this.gl.deleteTexture(texture);
        this.materialTextures.clear();
        this.gl.deleteProgram(this.program);
    }

    /**
     * Creates mesh.
     */
    private createMesh(mesh: MeshGeometry): GpuMesh {
        const positions = mesh.attributes["POSITION"];
        if (!positions || positions.itemSize !== 3 || positions.values.length === 0) {
            throw new Error("A decoded mesh has invalid position data.");
        }
        if (mesh.indices.length === 0 || mesh.indices.length % 3 !== 0) {
            throw new Error("A decoded mesh has invalid triangle indices.");
        }
        const vertexCount = positions.values.length / positions.itemSize;
        for (const index of mesh.indices) {
            if (index >= vertexCount) throw new Error("A decoded mesh has an out-of-range index.");
        }

        const buffers: WebGLBuffer[] = [];
        try {
            const positionBuffer = this.createBuffer(
                this.gl.ARRAY_BUFFER,
                positions.values,
                buffers
            );
            const indexBuffer = this.createBuffer(
                this.gl.ELEMENT_ARRAY_BUFFER,
                mesh.indices,
                buffers
            );
            const textureInfo = mesh.material?.baseColorTexture;
            const texCoord = textureInfo
                ? mesh.attributes[`TEXCOORD_${textureInfo.texCoord}`]
                : undefined;
            const texCoordBuffer =
                texCoord?.itemSize === 2
                    ? this.createBuffer(this.gl.ARRAY_BUFFER, texCoord.values, buffers)
                    : undefined;
            const baseColorTexture =
                textureInfo && texCoordBuffer ? this.getMaterialTexture(textureInfo) : undefined;
            const factor = mesh.material?.baseColorFactor ?? [1, 1, 1, 1];
            return {
                positionBuffer,
                indexBuffer,
                texCoordBuffer,
                baseColorTexture,
                materialColor: [factor[0], factor[1], factor[2]],
                surfaceOpacity: clamp(factor[3] * MATERIAL_OPACITY_SCALE, 0, 1),
                indexCount: mesh.indices.length
            };
        } catch (error) {
            for (const buffer of buffers) this.gl.deleteBuffer(buffer);
            throw error;
        }
    }

    /**
     * Returns material texture.
     */
    private getMaterialTexture(image: MeshTexture): WebGLTexture {
        const cachedTexture = this.materialTextures.get(image);
        if (cachedTexture) return cachedTexture;

        const texture = this.gl.createTexture();
        if (!texture) throw new Error("Could not allocate a model material texture.");
        this.materialTextures.set(image, texture);
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.REPEAT);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.REPEAT);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);
        this.gl.texImage2D(
            this.gl.TEXTURE_2D,
            0,
            this.gl.RGBA,
            1,
            1,
            0,
            this.gl.RGBA,
            this.gl.UNSIGNED_BYTE,
            new Uint8Array([255, 255, 255, 255])
        );
        return texture;
    }

    /**
     * Draws one surface with its material and texture.
     */
    private drawMesh(mesh: GpuMesh): void {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.positionBuffer);
        gl.enableVertexAttribArray(this.positionLocation);
        gl.vertexAttribPointer(this.positionLocation, 3, gl.FLOAT, false, 0, 0);
        if (mesh.texCoordBuffer) {
            gl.bindBuffer(gl.ARRAY_BUFFER, mesh.texCoordBuffer);
            gl.enableVertexAttribArray(this.texCoordLocation);
            gl.vertexAttribPointer(this.texCoordLocation, 2, gl.FLOAT, false, 0, 0);
        } else {
            gl.disableVertexAttribArray(this.texCoordLocation);
            gl.vertexAttrib2f(this.texCoordLocation, 0, 0);
        }
        gl.uniform3fv(this.uniformMaterialColor, mesh.materialColor);
        gl.uniform1f(this.uniformSurfaceOpacity, mesh.surfaceOpacity * this.surfaceReveal());
        gl.uniform1i(
            this.uniformHasBaseColorTexture,
            mesh.baseColorTexture && mesh.texCoordBuffer ? 1 : 0
        );
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mesh.baseColorTexture ?? null);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
        gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
    }

    /** Matches guide occlusion to the visible surface during the reveal. */
    private surfaceReveal(): number {
        const fade = clamp((this.revealProgress - 0.3) / 0.7, 0, 1);
        return fade * fade * (3 - 2 * fade);
    }

    /**
     * Uploads material texture.
     */
    private async uploadMaterialTexture(image: MeshTexture, texture: WebGLTexture): Promise<void> {
        const bitmap = await createImageBitmap(new Blob([image.data], { type: image.mimeType }));
        if (this.isDestroyed) {
            bitmap.close();
            return;
        }

        try {
            const gl = this.gl;
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.bindTexture(gl.TEXTURE_2D, null);
        } finally {
            bitmap.close();
        }
    }

    /**
     * Creates buffer.
     */
    private createBuffer(
        target: number,
        data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
        ownedBuffers: WebGLBuffer[]
    ): WebGLBuffer {
        const buffer = this.gl.createBuffer();
        if (!buffer) throw new Error("Could not allocate model geometry on the GPU.");
        ownedBuffers.push(buffer);
        this.gl.bindBuffer(target, buffer);
        this.gl.bufferData(target, data, this.gl.STATIC_DRAW);
        return buffer;
    }

    /**
     * Returns a required shader attribute location or throws if it is missing.
     */
    private requireAttribute(name: string): number {
        const location = this.gl.getAttribLocation(this.program, name);
        if (location < 0) throw new Error(`The model shader is missing ${name}.`);
        return location;
    }

    /**
     * Returns a required shader uniform location or throws if it is missing.
     */
    private requireUniform(name: string): WebGLUniformLocation {
        const location = this.gl.getUniformLocation(this.program, name);
        if (!location) throw new Error(`The model shader is missing ${name}.`);
        return location;
    }
}

/**
 * Clamps a value between its minimum and maximum bounds.
 */
function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(maximum, value));
}

/**
 * Applies the inverse rotation to a model-space vector.
 */
function inverseRotate(vector: Vector3, yaw: number, pitch: number): Vector3 {
    const afterPitch: Vector3 = [
        vector[0],
        Math.cos(pitch) * vector[1] - Math.sin(pitch) * vector[2],
        Math.sin(pitch) * vector[1] + Math.cos(pitch) * vector[2]
    ];
    return [
        Math.cos(yaw) * afterPitch[0] + Math.sin(yaw) * afterPitch[2],
        afterPitch[1],
        -Math.sin(yaw) * afterPitch[0] + Math.cos(yaw) * afterPitch[2]
    ];
}

/**
 * Returns the intersection between a ray and a triangle, if one exists.
 */
function intersectRayTriangle(
    origin: Vector3,
    direction: Vector3,
    positions: Float32Array<ArrayBuffer>,
    indexA: number,
    indexB: number,
    indexC: number
): { distance: number; position: Vector3 } | undefined {
    const offsetA = indexA * 3;
    const offsetB = indexB * 3;
    const offsetC = indexC * 3;
    const ax = positions[offsetA];
    const ay = positions[offsetA + 1];
    const az = positions[offsetA + 2];
    const bx = positions[offsetB];
    const by = positions[offsetB + 1];
    const bz = positions[offsetB + 2];
    const cx = positions[offsetC];
    const cy = positions[offsetC + 1];
    const cz = positions[offsetC + 2];
    const edge1: Vector3 = [bx! - ax!, by! - ay!, bz! - az!];
    const edge2: Vector3 = [cx! - ax!, cy! - ay!, cz! - az!];
    const pVector = cross(direction, edge2);
    const determinant = dot(edge1, pVector);
    if (Math.abs(determinant) < 1e-8) return undefined;

    const inverseDeterminant = 1 / determinant;
    const tVector: Vector3 = [origin[0] - ax!, origin[1] - ay!, origin[2] - az!];
    const u = dot(tVector, pVector) * inverseDeterminant;
    if (u < 0 || u > 1) return undefined;

    const qVector = cross(tVector, edge1);
    const v = dot(direction, qVector) * inverseDeterminant;
    if (v < 0 || u + v > 1) return undefined;

    const distance = dot(edge2, qVector) * inverseDeterminant;
    if (distance <= 0) return undefined;
    return {
        distance,
        position: [
            origin[0] + direction[0] * distance,
            origin[1] + direction[1] * distance,
            origin[2] + direction[2] * distance
        ]
    };
}

/**
 * Returns the cross product of two vectors.
 */
function cross(a: Vector3, b: Vector3): Vector3 {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * Returns the dot product of two vectors.
 */
function dot(a: Vector3, b: Vector3): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Returns bounds.
 */
function getBounds(meshes: MeshGeometry[]): ModelBounds {
    const bounds: ModelBounds = {
        minX: Infinity,
        minY: Infinity,
        minZ: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
        maxZ: -Infinity
    };

    for (const mesh of meshes) {
        const positions = mesh.attributes["POSITION"];
        if (!positions || positions.itemSize !== 3) {
            throw new Error("A decoded mesh is missing three-component positions.");
        }
        if (positions.values.length === 0 || positions.values.length % 3 !== 0) {
            throw new Error("A decoded mesh has an incomplete vertex.");
        }
        for (let i = 0; i < positions.values.length; i += positions.itemSize) {
            const x = positions.values[i]!;
            const y = positions.values[i + 1]!;
            const z = positions.values[i + 2]!;
            bounds.minX = Math.min(bounds.minX, x);
            bounds.minY = Math.min(bounds.minY, y);
            bounds.minZ = Math.min(bounds.minZ, z);
            bounds.maxX = Math.max(bounds.maxX, x);
            bounds.maxY = Math.max(bounds.maxY, y);
            bounds.maxZ = Math.max(bounds.maxZ, z);
        }
    }
    if (!Number.isFinite(bounds.minX)) throw new Error("The decoded model has no vertices.");
    return bounds;
}
