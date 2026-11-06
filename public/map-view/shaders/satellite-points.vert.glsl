#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_globeStart;
layout(location = 1) in vec2 a_mapStart;
layout(location = 2) in vec3 a_globeEnd;
layout(location = 3) in vec2 a_mapEnd;
layout(location = 4) in float a_isSearchResult;

uniform int u_isGlobe;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform float u_progress;
uniform float u_selectedPointSize;
uniform float u_unselectedPointSize;

flat out float v_visible;
flat out float v_isSearchResult;
out float v_relativeLongitude;

const float PI = 3.1415926535897932384626433832795;

void main() {
  v_isSearchResult = a_isSearchResult;

  if (u_isGlobe == 1) {
    vec3 worldPosition = mix(a_globeStart, a_globeEnd, u_progress);
    vec3 viewPosition = u_rotation * worldPosition;
    float projectedRadiusSquared = dot(viewPosition.xy, viewPosition.xy);
    float nearEarthSurfaceZ = sqrt(max(0.0, 1.0 - projectedRadiusSquared));
    bool outsideEarthSilhouette = projectedRadiusSquared > 1.0;
    bool inFrontOfEarth = viewPosition.z >= nearEarthSurfaceZ - 0.0001;
    v_visible = outsideEarthSilhouette || inFrontOfEarth ? 1.0 : 0.0;
    v_relativeLongitude = 0.0;
    gl_Position = vec4(viewPosition.x * u_globeScale.x, viewPosition.y * u_globeScale.y, 0.0, 1.0);
  } else {
    vec2 mapPosition = mix(a_mapStart, a_mapEnd, u_progress);
    float relativeLongitude = mapPosition.x + u_wrapOffset - u_center.x;
    v_relativeLongitude = relativeLongitude;
    v_visible = abs(relativeLongitude) <= PI + 0.000001 ? 1.0 : 0.0;
    gl_Position = vec4(
      relativeLongitude * u_mapScale.x,
      (mapPosition.y - u_centerMercatorY) * u_mapScale.y,
      0.0,
      1.0
    );
  }

  gl_PointSize = max(
    mix(u_unselectedPointSize, u_selectedPointSize, a_isSearchResult),
    1.0
  );
}
