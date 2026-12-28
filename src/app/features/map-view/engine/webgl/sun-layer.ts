import { rotateGlobePoint, type GlobePoint, type MapCameraView } from "./map-camera";
import { createShaderProgram } from "./shader-program";
import { WebGLBindings } from "./webgl-bindings";

const SUN_DISTANCE_VIEWPORT_RATIO = 2.0;
const SUN_RADIUS_CSS_PIXELS = 9;
const SUN_GLOW_RADIUS_MULTIPLIER = 3;

const SUN_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_position;
uniform vec2 u_center;
uniform vec2 u_quadRadius;
out vec2 v_localPosition;

void main() {
  v_localPosition = a_position;
  gl_Position = vec4(u_center + a_position * u_quadRadius, 0.0, 1.0);
}`;

const SUN_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_localPosition;
uniform float u_intensity;
uniform vec2 u_viewportSize;
uniform vec2 u_globeCenter;
uniform vec2 u_globeScale;
out vec4 outColor;

const float CORE_RADIUS = 0.33333333;

void main() {
  vec2 fragmentClipPosition = (gl_FragCoord.xy / u_viewportSize) * 2.0 - 1.0;
  vec2 globePosition = (fragmentClipPosition - u_globeCenter) / u_globeScale;
  if (dot(globePosition, globePosition) < 1.0) discard;

  float radius = length(v_localPosition);
  float edgeWidth = max(fwidth(radius), 0.001);
  float core = 1.0 - smoothstep(CORE_RADIUS - edgeWidth, CORE_RADIUS + edgeWidth, radius);
  float normalizedDiscRadius = clamp(radius / CORE_RADIUS, 0.0, 1.0);
  vec3 discColor = mix(
    vec3(1.0, 0.92, 0.76),
    vec3(1.0, 0.985, 0.91),
    smoothstep(0.0, 1.0, normalizedDiscRadius)
  );
  float haloDistance = max(radius - CORE_RADIUS, 0.0);
  float halo = 0.3 * exp(-pow(haloDistance / (CORE_RADIUS * 1.25), 2.0));
  float haloEdge = 1.0 - smoothstep(CORE_RADIUS * 2.45, CORE_RADIUS * 3.0, radius);
  halo *= haloEdge;
  float alpha = max(core, halo) * u_intensity;
  vec3 color = mix(vec3(0.68, 0.66, 0.61), discColor, core);
  outColor = vec4(color, alpha);
}`;

/**
 * Draws a Sun marker at an artificial, zoom-independent distance in the cached scene.
 */
export class SunLayer {
    private readonly program: WebGLProgram;

    /**
     * Creates a new sun layer instance.
     */
    public constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly bindings: WebGLBindings,
        private readonly screenQuadBuffer: WebGLBuffer
    ) {
        this.program = createShaderProgram(gl, SUN_VERTEX_SHADER, SUN_FRAGMENT_SHADER);
    }

    /**
     * Draws behind earth.
     */
    public drawBehindEarth(
        view: MapCameraView,
        intensity: number,
        sunDirection: Float32Array
    ): void {
        const viewSunDirection = this.getViewSunDirection(view, intensity, sunDirection);
        if (!viewSunDirection || viewSunDirection.z >= 0) return;
        this.drawMarker(view, viewSunDirection, intensity);
    }

    /**
     * Releases resources held by this object.
     */
    public destroy(): void {
        this.gl.deleteProgram(this.program);
    }

    /**
     * Returns view sun direction.
     */
    private getViewSunDirection(
        view: MapCameraView,
        intensity: number,
        sunDirection: Float32Array
    ): GlobePoint | null {
        if (view.mode !== "globe" || intensity <= 0) return null;

        return rotateGlobePoint(
            { x: sunDirection[0]!, y: sunDirection[1]!, z: sunDirection[2]! },
            view.centerLongitude,
            view.centerLatitude
        );
    }

    /**
     * Draws marker.
     */
    private drawMarker(view: MapCameraView, viewSunDirection: GlobePoint, intensity: number): void {
        const distancePixels = Math.min(view.width, view.height) * SUN_DISTANCE_VIEWPORT_RATIO;
        const centerX =
            view.centerOffsetClipX + viewSunDirection.x * ((2 * distancePixels) / view.width);
        const centerY =
            view.centerOffsetClipY + viewSunDirection.y * ((2 * distancePixels) / view.height);
        const quadRadiusPixels =
            SUN_RADIUS_CSS_PIXELS * view.pixelRatio * SUN_GLOW_RADIUS_MULTIPLIER;

        this.gl.useProgram(this.program);
        this.bindings.setUniform2f(this.program, "u_center", centerX, centerY);
        this.bindings.setUniform2f(
            this.program,
            "u_quadRadius",
            (2 * quadRadiusPixels) / view.width,
            (2 * quadRadiusPixels) / view.height
        );
        this.bindings.setUniform1f(this.program, "u_intensity", intensity);
        this.bindings.setUniform2f(this.program, "u_viewportSize", view.width, view.height);
        this.bindings.setUniform2f(
            this.program,
            "u_globeCenter",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform2f(
            this.program,
            "u_globeScale",
            view.globeScaleX,
            view.globeScaleY
        );
        this.bindings.bindMesh(this.program, this.screenQuadBuffer, "a_position", 2);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
        this.gl.disable(this.gl.BLEND);
    }
}
