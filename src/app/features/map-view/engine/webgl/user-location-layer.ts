import type { GPSCoordinates } from "../../../../shared/models/gps-coordinates.model";
import { mercatorY } from "../geometry/projection";
import type { MapCameraView } from "./map-camera";
import { createShaderProgram } from "./shader-program";
import { WebGLBindings } from "./webgl-bindings";

const USER_LOCATION_VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_globePosition;
layout(location = 1) in vec2 a_mapPosition;

uniform int u_isGlobe;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform float u_pixelRatio;

flat out float v_visible;
flat out float v_markerSize;
flat out float v_pixelRatio;
out float v_relativeLongitude;

const float PI = 3.1415926535897932384626433832795;

void main() {
  v_pixelRatio = u_pixelRatio;
  v_markerSize = 24.0 * u_pixelRatio;

  if (u_isGlobe == 1) {
    vec3 viewPosition = u_rotation * a_globePosition;
    float projectedRadiusSquared = dot(viewPosition.xy, viewPosition.xy);
    float nearEarthSurfaceZ = sqrt(max(0.0, 1.0 - projectedRadiusSquared));
    v_visible = viewPosition.z >= nearEarthSurfaceZ - 0.0001 ? 1.0 : 0.0;
    v_relativeLongitude = 0.0;
    gl_Position = vec4(
      viewPosition.x * u_globeScale.x + u_centerOffset.x,
      viewPosition.y * u_globeScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  } else {
    float relativeLongitude = a_mapPosition.x + u_wrapOffset - u_center.x;
    v_relativeLongitude = relativeLongitude;
    v_visible = abs(relativeLongitude) <= PI + 0.000001 ? 1.0 : 0.0;
    gl_Position = vec4(
      relativeLongitude * u_mapScale.x + u_centerOffset.x,
      (a_mapPosition.y - u_centerMercatorY) * u_mapScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  }

  gl_PointSize = v_markerSize;
}`;

const USER_LOCATION_FRAGMENT_SHADER = `#version 300 es
precision highp float;

flat in float v_visible;
flat in float v_markerSize;
flat in float v_pixelRatio;
in float v_relativeLongitude;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (v_visible < 0.5 || abs(v_relativeLongitude) > PI + 0.000001) discard;

  float radius = length(gl_PointCoord * 2.0 - 1.0) * v_markerSize * 0.5;
  float edgeWidth = max(fwidth(radius) * 0.5, 0.5);
  float blueCore = 1.0 - smoothstep(
    4.2 * v_pixelRatio - edgeWidth,
    4.8 * v_pixelRatio + edgeWidth,
    radius
  );
  float whiteEdge = 1.0 - smoothstep(
    6.0 * v_pixelRatio - edgeWidth,
    6.6 * v_pixelRatio + edgeWidth,
    radius
  );
  float whiteRing = max(whiteEdge - blueCore, 0.0);
  float halo = 1.0 - smoothstep(
    5.5 * v_pixelRatio,
    12.0 * v_pixelRatio,
    radius
  );
  float alpha = max(max(blueCore, whiteRing), halo * 0.22);
  vec3 color = mix(vec3(0.06, 0.53, 1.0), vec3(1.0), whiteRing);
  outColor = vec4(color, alpha);
}`;

const LOCATION_VERTEX_STRIDE_BYTES = 5 * Float32Array.BYTES_PER_ELEMENT;

/** Draws the user's location directly into the WebGL map scene. */
export class UserLocationLayer {
    private readonly program: WebGLProgram;
    private readonly vertexArray: WebGLVertexArrayObject;
    private readonly positionBuffer: WebGLBuffer;
    private hasLocation = false;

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
        if (!vertexArray || !positionBuffer) {
            if (vertexArray) gl.deleteVertexArray(vertexArray);
            if (positionBuffer) gl.deleteBuffer(positionBuffer);
            gl.deleteProgram(this.program);
            throw new Error("Could not allocate the WebGL2 user-location marker.");
        }
        this.vertexArray = vertexArray;
        this.positionBuffer = positionBuffer;

        gl.bindVertexArray(vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, LOCATION_VERTEX_STRIDE_BYTES, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, LOCATION_VERTEX_STRIDE_BYTES, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(
            1,
            2,
            gl.FLOAT,
            false,
            LOCATION_VERTEX_STRIDE_BYTES,
            3 * Float32Array.BYTES_PER_ELEMENT
        );
        gl.bindVertexArray(null);
    }

    setLocation(location: GPSCoordinates | null): void {
        this.hasLocation = location !== null;
        if (!location) return;

        const [latitude, longitude] = location;
        const latitudeRadians = (latitude * Math.PI) / 180;
        const longitudeRadians = (longitude * Math.PI) / 180;
        const cosLatitude = Math.cos(latitudeRadians);
        const position = new Float32Array([
            cosLatitude * Math.sin(longitudeRadians),
            Math.sin(latitudeRadians),
            cosLatitude * Math.cos(longitudeRadians),
            longitudeRadians,
            mercatorY(latitude)
        ]);

        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.positionBuffer);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, position);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
    }

    draw(view: MapCameraView): void {
        if (!this.hasLocation) return;

        const program = this.program;
        this.gl.useProgram(program);
        this.bindings.setUniform1i(program, "u_isGlobe", view.mode === "globe" ? 1 : 0);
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

        this.gl.bindVertexArray(this.vertexArray);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        for (const wrapOffset of view.mode === "globe" ? [0] : view.wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", wrapOffset);
            this.gl.drawArrays(this.gl.POINTS, 0, 1);
        }
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
    }

    destroy(): void {
        this.gl.deleteVertexArray(this.vertexArray);
        this.gl.deleteBuffer(this.positionBuffer);
        this.gl.deleteProgram(this.program);
    }
}
