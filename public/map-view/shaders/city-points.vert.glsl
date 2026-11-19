#version 300 es
precision highp float;

layout(location = 0) in vec3 a_globePosition;
layout(location = 1) in vec2 a_mapPosition;
layout(location = 2) in float a_scaleRank;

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
out float v_relativeLongitude;

const float PI = 3.1415926535897932384626433832795;

void main() {
  float pointSize = (a_scaleRank <= 2.0 ? 3.4 : 2.4) * u_pixelRatio;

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

  gl_PointSize = pointSize;
}
