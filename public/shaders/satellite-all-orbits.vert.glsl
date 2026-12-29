#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_eci;
layout(location = 1) in vec2 a_map;
layout(location = 2) in uint a_catalogIndex;

uniform int u_isGlobe;
uniform float u_globeGmst;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_center;
uniform vec2 u_centerOffset;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform float u_gmstDelta;
uniform sampler2D u_satelliteColors;
uniform int u_colorTextureWidth;
uniform float u_revealProgress;

out vec3 v_globeViewPosition;
flat out vec3 v_satelliteColor;
flat out float v_satelliteVisible;
flat out uint v_catalogIndex;
flat out float v_orbitReveal;

void main() {
  vec4 clipPosition;
  vec3 viewPosition = vec3(0.0);

  if (u_isGlobe == 1) {
    float sinGmst = sin(u_globeGmst);
    float cosGmst = cos(u_globeGmst);
    vec3 globePosition = vec3(
      -a_eci.x * sinGmst + a_eci.y * cosGmst,
      a_eci.z,
      a_eci.x * cosGmst + a_eci.y * sinGmst
    );
    viewPosition = u_rotation * globePosition;
    clipPosition = vec4(viewPosition.x * u_globeScale.x, viewPosition.y * u_globeScale.y, 0.0, 1.0);
  } else {
    float relativeLongitude = a_map.x - u_gmstDelta + u_wrapOffset - u_center.x;
    clipPosition = vec4(
      relativeLongitude * u_mapScale.x,
      (a_map.y - u_centerMercatorY) * u_mapScale.y,
      0.0,
      1.0
    );
  }

  clipPosition.xy += u_centerOffset;
  gl_Position = clipPosition;
  v_globeViewPosition = viewPosition;
  uint textureWidth = uint(max(u_colorTextureWidth, 1));
  ivec2 colorCoordinate = ivec2(
    int(a_catalogIndex % textureWidth),
    int(a_catalogIndex / textureWidth)
  );
  vec4 satelliteColor = texelFetch(u_satelliteColors, colorCoordinate, 0);
  v_satelliteColor = satelliteColor.rgb;
  v_satelliteVisible = satelliteColor.a;
  v_catalogIndex = a_catalogIndex;
  if (u_revealProgress >= 1.0) {
    v_orbitReveal = 1.0;
  } else {
    // Stagger satellites across the batch reveal so a whole batch does not fade at once.
    uint revealBucket = ((a_catalogIndex % 251u) * 73u + 19u) % 251u;
    float revealStart = float(revealBucket) * (0.75 / 250.0);
    v_orbitReveal = smoothstep(revealStart, revealStart + 0.25, u_revealProgress);
  }
}
