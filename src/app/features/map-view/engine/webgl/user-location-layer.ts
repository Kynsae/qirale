import type { GPSCoordinates } from "../../../../core/models/geo/gps-coordinates.model";
import { mercatorY } from "../geometry/projection";
import type { MapCameraView } from "./map-camera";
import { createShaderProgram } from "./shader-program";
import { WebGLBindings } from "./webgl-bindings";
import USER_LOCATION_VERTEX_SHADER from "@shaders/user-location.vert.glsl";
import USER_LOCATION_FRAGMENT_SHADER from "@shaders/user-location.frag.glsl";

const LOCATION_VERTEX_STRIDE_BYTES = 5 * Float32Array.BYTES_PER_ELEMENT;
const MARKER_VERTEX_STRIDE_BYTES = 4 * Float32Array.BYTES_PER_ELEMENT;
const MARKER_SEGMENTS = 48;
const MARKER_RADIUS_PIXELS = 6.6;
const MARKER_HEIGHT_PIXELS = 3.5;
const MARKER_SCALE = 0.9;

/**
 * Draws the user's location directly into the WebGL map scene.
 */
export class UserLocationLayer {
    private readonly program: WebGLProgram;
    private readonly vertexArray: WebGLVertexArrayObject;
    private readonly positionBuffer: WebGLBuffer;
    private readonly markerBuffer: WebGLBuffer;
    private readonly markerVertexCount: number;
    private hasLocation = false;
    private readonly locationNormal = new Float32Array(3);
    private readonly eastTangent = new Float32Array(3);
    private readonly northTangent = new Float32Array(3);

    /**
     * Creates a new user location layer instance.
     */
    constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly bindings: WebGLBindings
    ) {
        this.program = createShaderProgram(
            gl,
            USER_LOCATION_VERTEX_SHADER,
            USER_LOCATION_FRAGMENT_SHADER
        );

        const vertexArray = gl.createVertexArray();
        const positionBuffer = gl.createBuffer();
        const markerBuffer = gl.createBuffer();
        if (!vertexArray || !positionBuffer || !markerBuffer) {
            if (vertexArray) gl.deleteVertexArray(vertexArray);
            if (positionBuffer) gl.deleteBuffer(positionBuffer);
            if (markerBuffer) gl.deleteBuffer(markerBuffer);
            gl.deleteProgram(this.program);
            throw new Error("Could not allocate the WebGL2 user-location marker.");
        }
        this.vertexArray = vertexArray;
        this.positionBuffer = positionBuffer;
        this.markerBuffer = markerBuffer;

        const markerVertices = createExtrudedCircleVertices();
        this.markerVertexCount = markerVertices.length / 4;

        gl.bindVertexArray(vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, LOCATION_VERTEX_STRIDE_BYTES, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, LOCATION_VERTEX_STRIDE_BYTES, 0);
        gl.vertexAttribDivisor(0, 1);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(
            1,
            2,
            gl.FLOAT,
            false,
            LOCATION_VERTEX_STRIDE_BYTES,
            3 * Float32Array.BYTES_PER_ELEMENT
        );
        gl.vertexAttribDivisor(1, 1);

        gl.bindBuffer(gl.ARRAY_BUFFER, markerBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, markerVertices, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, MARKER_VERTEX_STRIDE_BYTES, 0);
        gl.vertexAttribDivisor(2, 0);
        gl.bindVertexArray(null);
    }

    /**
     * Updates the user location marker.
     */
    setLocation(location: GPSCoordinates | null): void {
        this.hasLocation = location !== null;
        if (!location) return;

        const [latitude, longitude] = location;
        const latitudeRadians = (latitude * Math.PI) / 180;
        const longitudeRadians = (longitude * Math.PI) / 180;
        const cosLatitude = Math.cos(latitudeRadians);
        const sinLatitude = Math.sin(latitudeRadians);
        const sinLongitude = Math.sin(longitudeRadians);
        const cosLongitude = Math.cos(longitudeRadians);

        // The radial vector points from Earth's center to the marker.
        // East and north span the tangent plane used by the extruded circle.
        this.locationNormal.set([
            cosLatitude * sinLongitude,
            sinLatitude,
            cosLatitude * cosLongitude
        ]);
        this.eastTangent.set([cosLongitude, 0, -sinLongitude]);
        this.northTangent.set([
            -sinLatitude * sinLongitude,
            cosLatitude,
            -sinLatitude * cosLongitude
        ]);

        const position = new Float32Array([
            ...this.locationNormal,
            longitudeRadians,
            mercatorY(latitude)
        ]);

        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.positionBuffer);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, position);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
    }

    /**
     * Draws the current layer.
     */
    draw(view: MapCameraView): void {
        if (!this.hasLocation) return;

        const program = this.program;
        const isGlobe = view.mode === "globe";
        this.gl.useProgram(program);
        this.bindings.setUniform1i(program, "u_isGlobe", isGlobe ? 1 : 0);
        this.bindings.setUniform1i(program, "u_drawExtrusion", 0);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, view.centerLatitude);
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        this.bindings.setUniform1f(program, "u_pixelRatio", view.pixelRatio);
        this.bindings.setUniform1f(program, "u_markerScale", MARKER_SCALE);
        this.bindings.setUniform1f(
            program,
            "u_globeRadiusPixels",
            Math.max(view.globeRadiusPixels, 1)
        );

        if (isGlobe) this.setGlobeMarkerGeometry(view);

        this.gl.bindVertexArray(this.vertexArray);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);

        if (isGlobe) {
            this.bindings.setUniform1f(program, "u_wrapOffset", 0);
            this.gl.drawArraysInstanced(this.gl.POINTS, 0, 1, 1);
            this.drawExtrudedGlobeMarker();
        } else {
            for (const wrapOffset of view.wrapOffsets) {
                this.bindings.setUniform1f(program, "u_wrapOffset", wrapOffset);
                this.gl.drawArraysInstanced(this.gl.POINTS, 0, 1, 1);
            }
        }

        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
    }

    /**
     * Releases resources held by this object.
     */
    destroy(): void {
        this.gl.deleteVertexArray(this.vertexArray);
        this.gl.deleteBuffer(this.positionBuffer);
        this.gl.deleteBuffer(this.markerBuffer);
        this.gl.deleteProgram(this.program);
    }

    private drawExtrudedGlobeMarker(): void {
        const program = this.program;
        this.bindings.setUniform1i(program, "u_drawExtrusion", 1);
        this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, this.markerVertexCount, 1);
    }

    private setGlobeMarkerGeometry(view: MapCameraView): void {
        const program = this.program;
        const globeRadiusPixels = Math.max(view.globeRadiusPixels, 1);
        const pixelsToGlobeUnits = view.pixelRatio / globeRadiusPixels;

        this.bindings.setUniform3f(
            program,
            "u_location",
            this.locationNormal[0],
            this.locationNormal[1],
            this.locationNormal[2]
        );
        this.bindings.setUniform3f(
            program,
            "u_east",
            this.eastTangent[0],
            this.eastTangent[1],
            this.eastTangent[2]
        );
        this.bindings.setUniform3f(
            program,
            "u_north",
            this.northTangent[0],
            this.northTangent[1],
            this.northTangent[2]
        );
        this.bindings.setUniform1f(
            program,
            "u_markerRadius",
            MARKER_RADIUS_PIXELS * MARKER_SCALE * pixelsToGlobeUnits
        );
        this.bindings.setUniform1f(
            program,
            "u_markerHeight",
            MARKER_HEIGHT_PIXELS * MARKER_SCALE * pixelsToGlobeUnits
        );
        this.bindings.setUniform1f(
            program,
            "u_markerRadiusPixels",
            MARKER_RADIUS_PIXELS * MARKER_SCALE * view.pixelRatio
        );
    }
}

/**
 * Creates a small, triangulated cylinder whose cap faces away from the Earth center.
 */
function createExtrudedCircleVertices(): Float32Array {
    const sideVertices: number[] = [];
    const capVertices: number[] = [];

    for (let segment = 0; segment < MARKER_SEGMENTS; segment += 1) {
        const angle = (segment / MARKER_SEGMENTS) * Math.PI * 2;
        const nextAngle = ((segment + 1) / MARKER_SEGMENTS) * Math.PI * 2;
        const x = Math.cos(angle);
        const y = Math.sin(angle);
        const nextX = Math.cos(nextAngle);
        const nextY = Math.sin(nextAngle);

        appendMarkerVertex(sideVertices, x, y, 0, 0);
        appendMarkerVertex(sideVertices, nextX, nextY, 0, 0);
        appendMarkerVertex(sideVertices, nextX, nextY, 1, 0);
        appendMarkerVertex(sideVertices, x, y, 0, 0);
        appendMarkerVertex(sideVertices, nextX, nextY, 1, 0);
        appendMarkerVertex(sideVertices, x, y, 1, 0);

        appendMarkerVertex(capVertices, 0, 0, 1, 1);
        appendMarkerVertex(capVertices, x, y, 1, 1);
        appendMarkerVertex(capVertices, nextX, nextY, 1, 1);
    }

    return new Float32Array([...sideVertices, ...capVertices]);
}

function appendMarkerVertex(
    vertices: number[],
    x: number,
    y: number,
    height: number,
    face: number
): void {
    vertices.push(x, y, height, face);
}
