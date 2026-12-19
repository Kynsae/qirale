import { OrbitCamera } from "./orbit-camera";
import type { OrbitGuideSegment } from "./orbit-guide-geometry";
import { BASE_ORTHOGRAPHIC_HALF_HEIGHT } from "./camera-projection";
import { createProgram } from "./webgl-program";

const FLOATS_PER_SEGMENT = 10;
const BYTES_PER_FLOAT = Float32Array.BYTES_PER_ELEMENT;

const ORBIT_GUIDE_VERTEX_SHADER = `#version 300 es
precision highp float;
const float STROKE_WIDTH = 1.725;
const float REAR_GUIDE_VERTICAL_OFFSET = 0.04;
layout(location = 0) in vec3 a_start;
in vec3 a_end;
in vec2 a_revealRange;
in float a_viewAligned;
in float a_opacity;
uniform vec3 u_center;
uniform vec3 u_anchor;
uniform vec2 u_screenCenter;
uniform float u_scale;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_distance;
uniform float u_aspect;
uniform float u_zoom;
uniform vec2 u_viewport;
uniform float u_pixelRatio;
out float v_alongPixels;
out float v_sidePixels;
out float v_segmentLength;
out float v_revealPosition;
flat out float v_halfWidth;
flat out float v_opacity;

mat3 rotationX(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
}

mat3 rotationY(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
}

vec3 transformPoint(vec3 point, mat3 rotation) {
  vec3 position = rotation * ((point - u_center) * u_scale);
  position.z -= u_distance;
  return position;
}

vec4 projectPoint(vec3 position) {
  float nearPlane = 0.01;
  float farPlane = 100.0;
  float fit = min(u_aspect, 1.0);
  float halfHeight = ${BASE_ORTHOGRAPHIC_HALF_HEIGHT.toFixed(1)} * u_zoom;
  return vec4(
    position.x * fit / (halfHeight * u_aspect),
    position.y * fit / halfHeight,
    (-2.0 * position.z - (farPlane + nearPlane)) / (farPlane - nearPlane),
    1.0
  );
}

void main() {
  mat3 cameraRotation = rotationX(-u_pitch) * rotationY(-u_yaw);
  mat3 alignment = rotationY(u_yaw * a_viewAligned);
  vec3 start = u_anchor + alignment * (a_start - u_anchor);
  vec3 end = u_anchor + alignment * (a_end - u_anchor);
  vec4 startClip = projectPoint(transformPoint(start, cameraRotation));
  vec4 endClip = projectPoint(transformPoint(end, cameraRotation));
  vec4 anchorClip = projectPoint(transformPoint(u_anchor, cameraRotation));
  vec2 anchorNdc = anchorClip.xy / anchorClip.w;
  vec2 startNdc = u_screenCenter + startClip.xy / startClip.w - anchorNdc;
  vec2 endNdc = u_screenCenter + endClip.xy / endClip.w - anchorNdc;
  float rearOffset = REAR_GUIDE_VERTICAL_OFFSET * min(u_aspect, 1.0) * a_viewAligned;
  startNdc.y -= rearOffset;
  endNdc.y -= rearOffset;

  vec2 deltaPixels = (endNdc - startNdc) * u_viewport * 0.5;
  float segmentLength = max(length(deltaPixels), 0.001);
  vec2 tangentPixels = deltaPixels / segmentLength;
  vec2 perpendicularPixels = vec2(-tangentPixels.y, tangentPixels.x);
  float halfWidth = STROKE_WIDTH * u_pixelRatio * 0.5;
  float along = (gl_VertexID == 1 || gl_VertexID == 3) ? 1.0 : 0.0;
  float side = gl_VertexID < 2 ? -1.0 : 1.0;
  vec4 clipPosition = mix(startClip, endClip, along);
  float capLength = halfWidth;
  vec2 capExtension = tangentPixels * (along == 0.0 ? -capLength : capLength);
  vec2 strokeOffset = (capExtension + perpendicularPixels * side * halfWidth) * 2.0 / u_viewport;
  clipPosition.xy = (mix(startNdc, endNdc, along) + strokeOffset) * clipPosition.w;
  gl_Position = clipPosition;
  v_halfWidth = halfWidth;
  v_alongPixels = along * segmentLength + (along == 0.0 ? -capLength : capLength);
  v_sidePixels = side * halfWidth;
  v_segmentLength = segmentLength;
  v_revealPosition = mix(a_revealRange.x, a_revealRange.y, along);
  v_opacity = a_opacity;
}`;

const ORBIT_GUIDE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in float v_alongPixels;
in float v_sidePixels;
in float v_segmentLength;
in float v_revealPosition;
flat in float v_halfWidth;
flat in float v_opacity;
out vec4 outColor;
uniform sampler2D u_depthTexture;
uniform vec2 u_viewport;
uniform float u_occlusionOpacity;
uniform float u_revealProgress;

void main() {
  float sceneDepth = texture(u_depthTexture, gl_FragCoord.xy / u_viewport).r;
  float visibility = gl_FragCoord.z - sceneDepth > 0.000005 ? 1.0 - u_occlusionOpacity : 1.0;
  float endDistance = max(-v_alongPixels, v_alongPixels - (v_segmentLength + v_halfWidth));
  float distanceToStroke = max(abs(v_sidePixels) - v_halfWidth, endDistance);
  float antialias = max(fwidth(distanceToStroke) * 2.0, 1.0);
  float coverage = 1.0 - smoothstep(-antialias, antialias, distanceToStroke);
  float reveal = u_revealProgress >= 1.0 ? 1.0 :
    (u_revealProgress <= 0.0 ? 0.0 :
      1.0 - smoothstep(u_revealProgress * 1.1 - 0.1, u_revealProgress * 1.1, v_revealPosition));
  float alpha = coverage * 0.6 * visibility * reveal * v_opacity;
  outColor = vec4(vec3(0.52) * alpha, alpha);
}`;

/**
 * Describes the orbit guide uniforms contract.
 */
interface OrbitGuideUniforms {
    center: WebGLUniformLocation;
    anchor: WebGLUniformLocation;
    screenCenter: WebGLUniformLocation;
    scale: WebGLUniformLocation;
    yaw: WebGLUniformLocation;
    pitch: WebGLUniformLocation;
    distance: WebGLUniformLocation;
    aspect: WebGLUniformLocation;
    zoom: WebGLUniformLocation;
    viewport: WebGLUniformLocation;
    pixelRatio: WebGLUniformLocation;
    depthTexture: WebGLUniformLocation;
    occlusionOpacity: WebGLUniformLocation;
    revealProgress: WebGLUniformLocation;
}

/**
 * Satellite-specific fixed-size baseline circle with model-depth clipping.
 */
export class OrbitGuideRenderer {
    private readonly program: WebGLProgram;
    private readonly vertexArray: WebGLVertexArrayObject;
    private readonly buffer: WebGLBuffer;
    private readonly startLocation: number;
    private readonly endLocation: number;
    private readonly revealRangeLocation: number;
    private readonly viewAlignedLocation: number;
    private readonly opacityLocation: number;
    private readonly uniforms: OrbitGuideUniforms;

    /**
     * Creates a new orbit guide renderer instance.
     */
    constructor(
        private readonly gl: WebGL2RenderingContext,
        segments: readonly OrbitGuideSegment[],
        private readonly anchor: [number, number, number],
        private readonly screenCenter: [number, number]
    ) {
        if (segments.length === 0) throw new RangeError("Orbit guide segments are required.");
        this.program = createProgram(
            gl,
            ORBIT_GUIDE_VERTEX_SHADER,
            ORBIT_GUIDE_FRAGMENT_SHADER,
            "the orbit guide shader program"
        );
        const vertexArray = gl.createVertexArray();
        const buffer = gl.createBuffer();
        if (!vertexArray || !buffer) {
            if (vertexArray) gl.deleteVertexArray(vertexArray);
            if (buffer) gl.deleteBuffer(buffer);
            gl.deleteProgram(this.program);
            throw new Error("Could not allocate orbit guide geometry.");
        }
        this.vertexArray = vertexArray;
        this.buffer = buffer;

        try {
            this.startLocation = this.requireAttribute("a_start");
            this.endLocation = this.requireAttribute("a_end");
            this.revealRangeLocation = this.requireAttribute("a_revealRange");
            this.viewAlignedLocation = this.requireAttribute("a_viewAligned");
            this.opacityLocation = this.requireAttribute("a_opacity");
            this.uniforms = {
                center: this.requireUniform("u_center"),
                anchor: this.requireUniform("u_anchor"),
                screenCenter: this.requireUniform("u_screenCenter"),
                scale: this.requireUniform("u_scale"),
                yaw: this.requireUniform("u_yaw"),
                pitch: this.requireUniform("u_pitch"),
                distance: this.requireUniform("u_distance"),
                aspect: this.requireUniform("u_aspect"),
                zoom: this.requireUniform("u_zoom"),
                viewport: this.requireUniform("u_viewport"),
                pixelRatio: this.requireUniform("u_pixelRatio"),
                depthTexture: this.requireUniform("u_depthTexture"),
                occlusionOpacity: this.requireUniform("u_occlusionOpacity"),
                revealProgress: this.requireUniform("u_revealProgress")
            };
            this.uploadSegments(segments);
        } catch (error) {
            gl.deleteBuffer(this.buffer);
            gl.deleteVertexArray(this.vertexArray);
            gl.deleteProgram(this.program);
            throw error;
        }
    }

    /**
     * Renders the orbit guide view.
     * @param width - Width used by this operation.
     * @param height - Height used by this operation.
     */
    render(
        camera: OrbitCamera,
        center: Float32Array,
        scale: number,
        aspect: number,
        width: number,
        height: number,
        pixelRatio: number,
        depthTexture: WebGLTexture,
        occlusionOpacity: number,
        revealProgress: number
    ): void {
        const gl = this.gl;
        gl.viewport(0, 0, width, height);
        gl.useProgram(this.program);
        gl.uniform3fv(this.uniforms.center, center);
        gl.uniform3fv(this.uniforms.anchor, this.anchor);
        gl.uniform2fv(this.uniforms.screenCenter, this.screenCenter);
        gl.uniform1f(this.uniforms.scale, scale);
        gl.uniform1f(this.uniforms.yaw, camera.yaw);
        gl.uniform1f(this.uniforms.pitch, camera.pitch);
        gl.uniform1f(this.uniforms.distance, camera.distance);
        gl.uniform1f(this.uniforms.aspect, aspect);
        gl.uniform1f(this.uniforms.zoom, camera.zoom);
        gl.uniform2f(this.uniforms.viewport, width, height);
        gl.uniform1f(this.uniforms.pixelRatio, pixelRatio);
        gl.uniform1f(this.uniforms.occlusionOpacity, occlusionOpacity);
        gl.uniform1f(this.uniforms.revealProgress, revealProgress);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, depthTexture);
        gl.uniform1i(this.uniforms.depthTexture, 0);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.MAX);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.bindVertexArray(this.vertexArray);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.segmentCount);
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
    }

    /**
     * Releases resources held by this object.
     */
    destroy(): void {
        this.gl.deleteBuffer(this.buffer);
        this.gl.deleteVertexArray(this.vertexArray);
        this.gl.deleteProgram(this.program);
    }

    private segmentCount = 0;

    /**
     * Uploads segments.
     */
    private uploadSegments(segments: readonly OrbitGuideSegment[]): void {
        const values = new Float32Array(segments.length * FLOATS_PER_SEGMENT);
        let offset = 0;
        for (const { start, end, revealStart, revealEnd, viewAligned, opacity } of segments) {
            for (const coordinate of start) values[offset++] = coordinate;
            for (const coordinate of end) values[offset++] = coordinate;
            values[offset++] = revealStart;
            values[offset++] = revealEnd;
            values[offset++] = viewAligned ? 1 : 0;
            values[offset++] = opacity;
        }
        const gl = this.gl;
        gl.bindVertexArray(this.vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
        this.bindInstanceAttribute(this.startLocation, 3, 0);
        this.bindInstanceAttribute(this.endLocation, 3, 3 * BYTES_PER_FLOAT);
        this.bindInstanceAttribute(this.revealRangeLocation, 2, 6 * BYTES_PER_FLOAT);
        this.bindInstanceAttribute(this.viewAlignedLocation, 1, 8 * BYTES_PER_FLOAT);
        this.bindInstanceAttribute(this.opacityLocation, 1, 9 * BYTES_PER_FLOAT);
        gl.bindVertexArray(null);
        this.segmentCount = segments.length;
    }

    /**
     * Binds an instanced vertex attribute to the active vertex array.
     */
    private bindInstanceAttribute(location: number, size: number, offset: number): void {
        this.gl.enableVertexAttribArray(location);
        this.gl.vertexAttribPointer(
            location,
            size,
            this.gl.FLOAT,
            false,
            FLOATS_PER_SEGMENT * BYTES_PER_FLOAT,
            offset
        );
        this.gl.vertexAttribDivisor(location, 1);
    }

    /**
     * Returns a required shader attribute location or throws if it is missing.
     */
    private requireAttribute(name: string): number {
        const location = this.gl.getAttribLocation(this.program, name);
        if (location < 0) throw new Error(`The orbit guide shader is missing ${name}.`);
        return location;
    }

    /**
     * Returns a required shader uniform location or throws if it is missing.
     */
    private requireUniform(name: string): WebGLUniformLocation {
        const location = this.gl.getUniformLocation(this.program, name);
        if (!location) throw new Error(`The orbit guide shader is missing ${name}.`);
        return location;
    }
}
