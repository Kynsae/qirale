import type { MapAssets } from "../assets/map-assets.model";
import type { FillDrawCommand } from "../geometry/map-geometry.model";
import { rotateGlobePoint, type GlobePoint, type MapCameraView } from "./map-camera";
import { WebGLBindings } from "./webgl-bindings";
import { createShaderProgram } from "./shader-program";
import { MAP_BORDER_COLOR } from "./map-colors";

const LAND_COLOR: [number, number, number, number] = [0.15, 0.15, 0.15, 1];

/**
 * Describes the mesh buffer contract.
 */
interface MeshBuffer {
    buffer: WebGLBuffer | null;
    vertexCount: number;
    componentCount: number;
    componentType: number;
    normalized: boolean;
}

/**
 * Describes the mesh collection contract.
 */
interface MeshCollection {
    globeSurface: MeshBuffer;
    globeFillCommands: FillDrawCommand[];
    mercatorSurface: MeshBuffer;
    mercatorFillCommands: FillDrawCommand[];
    countryBorderLines: MeshBuffer;
    countryBorderGeoLines: MeshBuffer;
}

/**
 * Draws the cached land, borders, and atmosphere layers for the map scene.
 */
export class MapSurfaceLayer {
    /**
     * GPU RESOURCES
     */
    private landProgram?: WebGLProgram;
    private mercatorOceanProgram?: WebGLProgram;
    private mercatorSunlightProgram?: WebGLProgram;
    private borderProgram?: WebGLProgram;
    private globeGeometryProgram?: WebGLProgram;
    private atmosphereProgram?: WebGLProgram;
    private meshes?: MeshCollection;

    /**
     * DEPENDENCIES
     */
    /**
     * Creates a new map surface layer instance.
     */
    public constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly canvas: HTMLCanvasElement,
        private readonly bindings: WebGLBindings,
        private readonly screenQuadBuffer: WebGLBuffer
    ) {}

    /**
     * Checks whether the rendering resources are ready.
     */
    public get isReady(): boolean {
        return Boolean(
            this.landProgram &&
            this.mercatorOceanProgram &&
            this.mercatorSunlightProgram &&
            this.borderProgram &&
            this.globeGeometryProgram &&
            this.atmosphereProgram &&
            this.meshes
        );
    }

    /**
     * Loads the map assets required by this layer.
     */
    public loadAssets({ landMeshes, shaders }: MapAssets): void {
        this.landProgram = createShaderProgram(this.gl, shaders.landVertex, shaders.landFragment);
        this.mercatorOceanProgram = createShaderProgram(
            this.gl,
            shaders.mercatorOceanVertex,
            shaders.mercatorOceanFragment
        );
        this.mercatorSunlightProgram = createShaderProgram(
            this.gl,
            shaders.mercatorSunlightVertex,
            shaders.mercatorSunlightFragment
        );
        this.borderProgram = createShaderProgram(
            this.gl,
            shaders.borderVertex,
            shaders.borderFragment
        );
        this.globeGeometryProgram = createShaderProgram(
            this.gl,
            shaders.globeVertex,
            shaders.globeFragment
        );
        this.atmosphereProgram = createShaderProgram(
            this.gl,
            shaders.atmosphereVertex,
            shaders.atmosphereFragment
        );
        this.meshes = {
            globeSurface: this.createMesh(landMeshes.globeSurface, 3, true),
            globeFillCommands: landMeshes.globeFillCommands,
            mercatorSurface: this.createMesh(landMeshes.mercatorSurface),
            mercatorFillCommands: landMeshes.mercatorFillCommands,
            countryBorderLines: this.createMesh(landMeshes.countryBorderLines),
            countryBorderGeoLines: this.createMesh(landMeshes.countryBorderGeoLines, 3, true)
        };
    }

    /**
     * Draws map surface.
     */
    public drawMapSurface(
        view: MapCameraView,
        dayNightAmount: number,
        sunDirection: Float32Array
    ): void {
        const meshes = this.meshes;
        if (!meshes) return;

        if (view.mode === "globe") {
            this.drawGlobeLand(view, dayNightAmount, sunDirection, meshes);
            this.drawGlobeBorders(view, dayNightAmount, sunDirection, meshes);
            return;
        }

        if (dayNightAmount > 0) {
            this.drawMercatorOcean(view, dayNightAmount, sunDirection);
        }
        this.drawMercatorLand(view, dayNightAmount, sunDirection, meshes);
        const sunlightProgram = dayNightAmount > 0 ? this.mercatorSunlightProgram : undefined;
        const program = sunlightProgram ?? this.borderProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, view.centerLatitude);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        if (sunlightProgram)
            this.setMercatorSunlightUniforms(program, dayNightAmount, sunDirection);
        this.bindings.setUniform4f(program, "u_color", MAP_BORDER_COLOR);
        this.gl.lineWidth(1);
        for (const offset of view.wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", offset);
            this.drawLines(program, meshes.countryBorderLines, "a_mapPosition");
        }
    }

    /**
     * Draws atmosphere.
     */
    public drawAtmosphere(
        view: MapCameraView,
        dayNightAmount: number,
        sunDirection: Float32Array
    ): void {
        if (view.mode !== "globe") return;
        const viewSunDirection = rotateGlobePoint(
            { x: sunDirection[0], y: sunDirection[1], z: sunDirection[2] },
            view.centerLongitude,
            view.centerLatitude
        );
        this.drawAtmosphereLayer(view, dayNightAmount, viewSunDirection);
    }

    /**
     * Releases resources held by this object.
     */
    public destroy(): void {
        if (this.landProgram) this.gl.deleteProgram(this.landProgram);
        if (this.mercatorOceanProgram) this.gl.deleteProgram(this.mercatorOceanProgram);
        if (this.mercatorSunlightProgram) this.gl.deleteProgram(this.mercatorSunlightProgram);
        if (this.borderProgram) this.gl.deleteProgram(this.borderProgram);
        if (this.globeGeometryProgram) this.gl.deleteProgram(this.globeGeometryProgram);
        if (this.atmosphereProgram) this.gl.deleteProgram(this.atmosphereProgram);
        if (this.meshes) {
            this.gl.deleteBuffer(this.meshes.globeSurface.buffer);
            this.gl.deleteBuffer(this.meshes.mercatorSurface.buffer);
            this.gl.deleteBuffer(this.meshes.countryBorderLines.buffer);
            this.gl.deleteBuffer(this.meshes.countryBorderGeoLines.buffer);
        }
    }

    /**
     * Draws globe land.
     */
    private drawGlobeLand(
        view: MapCameraView,
        dayNightAmount: number,
        sunDirection: Float32Array,
        meshes: MeshCollection
    ): void {
        const program = this.globeGeometryProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform1f(program, "u_dayNightEnabled", dayNightAmount);
        this.bindings.setUniform3f(
            program,
            "u_sunDirection",
            sunDirection[0],
            sunDirection[1],
            sunDirection[2]
        );
        for (const command of meshes.globeFillCommands) {
            if (command.water) continue;
            this.bindings.setUniform4f(program, "u_color", LAND_COLOR);
            this.drawMeshRange(
                program,
                meshes.globeSurface,
                command.firstVertex,
                command.vertexCount,
                "a_spherePosition"
            );
        }
    }

    /**
     * Draws mercator land.
     */
    private drawMercatorLand(
        view: MapCameraView,
        dayNightAmount: number,
        sunDirection: Float32Array,
        meshes: MeshCollection
    ): void {
        const sunlightProgram = dayNightAmount > 0 ? this.mercatorSunlightProgram : undefined;
        const program = sunlightProgram ?? this.landProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, view.centerLatitude);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        if (sunlightProgram)
            this.setMercatorSunlightUniforms(program, dayNightAmount, sunDirection);

        for (const offset of view.wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", offset);
            for (const command of meshes.mercatorFillCommands) {
                if (command.water) continue;
                this.bindings.setUniform4f(program, "u_color", LAND_COLOR);
                this.drawMeshRange(
                    program,
                    meshes.mercatorSurface,
                    command.firstVertex,
                    command.vertexCount,
                    "a_mapPosition"
                );
            }
        }
    }

    /**
     * Draws mercator ocean.
     */
    private drawMercatorOcean(
        view: MapCameraView,
        dayNightAmount: number,
        sunDirection: Float32Array
    ): void {
        const program = this.mercatorOceanProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform2f(
            program,
            "u_mapCenter",
            view.centerLongitude,
            view.centerMercatorY
        );
        this.bindings.setUniform1f(program, "u_dayNightEnabled", dayNightAmount);
        this.bindings.setUniform3f(
            program,
            "u_sunDirection",
            sunDirection[0],
            sunDirection[1],
            sunDirection[2]
        );
        this.bindings.bindMesh(program, this.screenQuadBuffer, "a_position", 2);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
        this.gl.disable(this.gl.BLEND);
    }

    /**
     * Sets mercator sunlight uniforms.
     */
    private setMercatorSunlightUniforms(
        program: WebGLProgram,
        dayNightAmount: number,
        sunDirection: Float32Array
    ): void {
        this.bindings.setUniform1f(program, "u_dayNightEnabled", dayNightAmount);
        this.bindings.setUniform3f(
            program,
            "u_sunDirection",
            sunDirection[0],
            sunDirection[1],
            sunDirection[2]
        );
    }

    /**
     * Draws globe borders.
     */
    private drawGlobeBorders(
        view: MapCameraView,
        dayNightAmount: number,
        sunDirection: Float32Array,
        meshes: MeshCollection
    ): void {
        const program = this.globeGeometryProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform1f(program, "u_dayNightEnabled", dayNightAmount);
        this.bindings.setUniform3f(
            program,
            "u_sunDirection",
            sunDirection[0],
            sunDirection[1],
            sunDirection[2]
        );
        this.bindings.setUniform4f(program, "u_color", MAP_BORDER_COLOR);
        this.gl.lineWidth(1);
        this.drawLines(program, meshes.countryBorderGeoLines, "a_spherePosition");
    }

    /**
     * Draws atmosphere layer.
     */
    private drawAtmosphereLayer(
        view: MapCameraView,
        dayNightAmount: number,
        viewSunDirection: GlobePoint
    ): void {
        const program = this.atmosphereProgram;
        if (!program) return;
        const bounds = this.canvas.getBoundingClientRect();
        const pixelsPerCssPixel = Math.max(
            view.width / Math.max(bounds.width, 1),
            view.height / Math.max(bounds.height, 1)
        );
        const strokeWidth = pixelsPerCssPixel / view.globeRadiusPixels;

        this.gl.useProgram(program);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform1f(program, "u_edgeExtent", 1 + strokeWidth * 5);
        this.bindings.setUniform1f(program, "u_strokeWidth", strokeWidth);
        this.bindings.setUniform1f(program, "u_dayNightEnabled", dayNightAmount);
        this.bindings.setUniform3f(
            program,
            "u_sunDirection",
            viewSunDirection.x,
            viewSunDirection.y,
            viewSunDirection.z
        );
        this.bindings.bindMesh(program, this.screenQuadBuffer, "a_position", 2);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
        this.gl.disable(this.gl.BLEND);
    }

    /**
     * Draws mesh range.
     */
    private drawMeshRange(
        program: WebGLProgram,
        mesh: MeshBuffer,
        firstVertex: number,
        vertexCount: number,
        attribute = "a_geo"
    ): void {
        if (!mesh.buffer || vertexCount === 0) return;
        this.bindings.bindMesh(
            program,
            mesh.buffer,
            attribute,
            mesh.componentCount,
            mesh.componentType,
            mesh.normalized
        );
        this.gl.drawArrays(this.gl.TRIANGLES, firstVertex, vertexCount);
    }

    /**
     * Draws lines.
     */
    private drawLines(program: WebGLProgram, mesh: MeshBuffer, attribute: string): void {
        if (!mesh.buffer || mesh.vertexCount === 0) return;
        this.bindings.bindMesh(
            program,
            mesh.buffer,
            attribute,
            mesh.componentCount,
            mesh.componentType,
            mesh.normalized
        );
        this.gl.drawArrays(this.gl.LINES, 0, mesh.vertexCount);
    }

    /**
     * Creates mesh.
     */
    private createMesh(
        data: Float32Array | Int16Array,
        componentCount = 2,
        normalized = false
    ): MeshBuffer {
        const buffer = this.gl.createBuffer();
        if (!buffer) throw new Error("Could not allocate the WebGL2 land mesh.");
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.STATIC_DRAW);
        return {
            buffer,
            vertexCount: data.length / componentCount,
            componentCount,
            componentType: data instanceof Int16Array ? this.gl.SHORT : this.gl.FLOAT,
            normalized
        };
    }
}
