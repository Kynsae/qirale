#version 300 es
precision highp float;
precision highp int;

uniform int u_isGlobe;
uniform int u_drawExtrusion;
uniform float u_pixelRatio;
uniform float u_markerScale;
uniform float u_globeRadiusPixels;
uniform float u_markerRadiusPixels;

flat in float v_markerSize;
flat in float v_face;
in vec3 v_viewPosition;
in vec2 v_markerCoordinate;
in float v_sideLighting;
in float v_sideFacing;
out vec4 outColor;

bool isVisibleOnGlobe(vec2 positionXY, float positionZ) {
  float projectedRadiusSquared = dot(positionXY, positionXY);
  if (projectedRadiusSquared > 1.0) return true;

  float nearEarthSurfaceZ = sqrt(max(0.0, 1.0 - projectedRadiusSquared));
  return positionZ >= nearEarthSurfaceZ - 0.0001;
}

void main() {
  if (u_isGlobe == 1) {
    vec2 fragmentPositionXY = v_viewPosition.xy;
    if (u_drawExtrusion == 0) {
      vec2 pointOffset = (gl_PointCoord * 2.0 - 1.0) *
        (v_markerSize * 0.5 / u_globeRadiusPixels);
      fragmentPositionXY += pointOffset;
    }
    if (!isVisibleOnGlobe(fragmentPositionXY, v_viewPosition.z)) discard;
  }

  if (u_drawExtrusion == 1) {
    if (v_face < 0.5) {
      if (v_sideFacing <= 0.0) discard;
      vec3 sideColor = vec3(0.035, 0.32, 0.66) * v_sideLighting;
      outColor = vec4(sideColor, 1.0);
      return;
    }

    float radius = length(v_markerCoordinate) * u_markerRadiusPixels;
    float edgeWidth = max(fwidth(radius) * 0.5, 0.5);
    float blueCore = 1.0 - smoothstep(
      4.2 * u_pixelRatio * u_markerScale - edgeWidth,
      4.8 * u_pixelRatio * u_markerScale + edgeWidth,
      radius
    );
    float whiteEdge = 1.0 - smoothstep(
      6.0 * u_pixelRatio * u_markerScale - edgeWidth,
      6.6 * u_pixelRatio * u_markerScale + edgeWidth,
      radius
    );
    float whiteRing = max(whiteEdge - blueCore, 0.0);
    vec3 color = mix(vec3(0.06, 0.53, 1.0), vec3(0.82, 0.92, 1.0), whiteRing);
    outColor = vec4(color, max(blueCore, whiteRing));
    return;
  }

  float radius = length(gl_PointCoord * 2.0 - 1.0) * v_markerSize * 0.5;
  float edgeWidth = max(fwidth(radius) * 0.5, 0.5);
  float halo = 1.0 - smoothstep(
    5.5 * u_pixelRatio * u_markerScale,
    12.0 * u_pixelRatio * u_markerScale,
    radius
  );

  if (u_isGlobe == 1) {
    outColor = vec4(vec3(0.06, 0.53, 1.0), halo * 0.22);
    return;
  }

  float blueCore = 1.0 - smoothstep(
    4.2 * u_pixelRatio * u_markerScale - edgeWidth,
    4.8 * u_pixelRatio * u_markerScale + edgeWidth,
    radius
  );
  float whiteEdge = 1.0 - smoothstep(
    6.0 * u_pixelRatio * u_markerScale - edgeWidth,
    6.6 * u_pixelRatio * u_markerScale + edgeWidth,
    radius
  );
  float whiteRing = max(whiteEdge - blueCore, 0.0);
  float alpha = max(max(blueCore, whiteRing), halo * 0.22);
  vec3 color = mix(vec3(0.06, 0.53, 1.0), vec3(0.82, 0.92, 1.0), whiteRing);
  outColor = vec4(color, alpha);
}
