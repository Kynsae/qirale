#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_globeStart;
layout(location = 1) in vec2 a_mapStart;
layout(location = 2) in vec3 a_globeStartTangent;
layout(location = 3) in vec2 a_mapStartTangent;
layout(location = 4) in vec3 a_globeEnd;
layout(location = 5) in vec2 a_mapEnd;
layout(location = 6) in vec3 a_globeEndTangent;
layout(location = 7) in vec2 a_mapEndTangent;
layout(location = 8) in float a_isSelected;
layout(location = 9) in float a_opacity;
layout(location = 10) in float a_pointSize;
layout(location = 11) in float a_isActive;
layout(location = 12) in float a_isValid;

uniform int u_isGlobe;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform float u_progress;
uniform float u_pixelRatio;
uniform int u_hoveredSatelliteIndex;
uniform float u_hoverRingGap;
uniform float u_hoverRingWidth;

flat out float v_visible;
flat out float v_isHovered;
flat out float v_pointSize;
flat out float v_renderedSize;
flat out float v_opacity;
flat out float v_isActive;
out float v_relativeLongitude;

const float PI = 3.1415926535897932384626433832795;

vec3 interpolateHermite(vec3 start, vec3 startTangent, vec3 end, vec3 endTangent, float progress) {
  float progressSquared = progress * progress;
  float progressCubed = progressSquared * progress;
  return (2.0 * progressCubed - 3.0 * progressSquared + 1.0) * start +
    (progressCubed - 2.0 * progressSquared + progress) * startTangent +
    (-2.0 * progressCubed + 3.0 * progressSquared) * end +
    (progressCubed - progressSquared) * endTangent;
}

vec2 interpolateHermite(vec2 start, vec2 startTangent, vec2 end, vec2 endTangent, float progress) {
  float progressSquared = progress * progress;
  float progressCubed = progressSquared * progress;
  return (2.0 * progressCubed - 3.0 * progressSquared + 1.0) * start +
    (progressCubed - 2.0 * progressSquared + progress) * startTangent +
    (-2.0 * progressCubed + 3.0 * progressSquared) * end +
    (progressCubed - progressSquared) * endTangent;
}

void main() {
  v_opacity = a_opacity;
  v_isActive = a_isActive;
  v_isHovered = gl_VertexID == u_hoveredSatelliteIndex && a_isSelected > 0.5 ? 1.0 : 0.0;
  v_pointSize = max(a_pointSize * u_pixelRatio, 1.0);
  v_renderedSize = v_pointSize +
    2.0 * (u_hoverRingGap + 1.5 * u_hoverRingWidth) * v_isHovered;
  if (a_isValid < 0.5) {
    v_visible = 0.0;
    v_relativeLongitude = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 1.0;
    return;
  }

  if (u_isGlobe == 1) {
    vec3 worldPosition = interpolateHermite(
      a_globeStart,
      a_globeStartTangent,
      a_globeEnd,
      a_globeEndTangent,
      u_progress
    );
    vec3 viewPosition = u_rotation * worldPosition;
    float projectedRadiusSquared = dot(viewPosition.xy, viewPosition.xy);
    float nearEarthSurfaceZ = sqrt(max(0.0, 1.0 - projectedRadiusSquared));
    bool outsideEarthSilhouette = projectedRadiusSquared > 1.0;
    bool inFrontOfEarth = viewPosition.z >= nearEarthSurfaceZ - 0.0001;
    v_visible = a_isActive > 0.5 || outsideEarthSilhouette || inFrontOfEarth ? 1.0 : 0.0;
    v_relativeLongitude = 0.0;
    gl_Position = vec4(
      viewPosition.x * u_globeScale.x + u_centerOffset.x,
      viewPosition.y * u_globeScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  } else {
    vec2 mapPosition = interpolateHermite(
      a_mapStart,
      a_mapStartTangent,
      a_mapEnd,
      a_mapEndTangent,
      u_progress
    );
    float relativeLongitude = mapPosition.x + u_wrapOffset - u_center.x;
    v_relativeLongitude = relativeLongitude;
    v_visible = abs(relativeLongitude) <= PI + 0.000001 ? 1.0 : 0.0;
    gl_Position = vec4(
      relativeLongitude * u_mapScale.x + u_centerOffset.x,
      (mapPosition.y - u_centerMercatorY) * u_mapScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  }

  gl_PointSize = v_renderedSize;
}
