#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_globePosition;
layout(location = 1) in vec2 a_mapPosition;
layout(location = 2) in vec4 a_markerVertex;

uniform int u_isGlobe;
uniform int u_drawExtrusion;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform float u_pixelRatio;
uniform float u_markerScale;
uniform float u_globeRadiusPixels;
uniform vec3 u_location;
uniform vec3 u_east;
uniform vec3 u_north;
uniform float u_markerRadius;
uniform float u_markerHeight;

flat out float v_markerSize;
flat out float v_face;
out vec3 v_viewPosition;
out vec2 v_markerCoordinate;
out float v_sideLighting;
out float v_sideFacing;

void main() {
  v_markerSize = 24.0 * u_pixelRatio * u_markerScale;
  v_markerCoordinate = a_markerVertex.xy;
  v_face = a_markerVertex.w;
  v_sideLighting = 1.0;
  v_sideFacing = 1.0;

  if (u_isGlobe == 1) {
    vec3 globePosition = a_globePosition;
    if (u_drawExtrusion == 1) {
      vec3 tangentOffset = u_east * a_markerVertex.x + u_north * a_markerVertex.y;
      globePosition +=
        tangentOffset * u_markerRadius + u_location * a_markerVertex.z * u_markerHeight;
      if (v_face < 0.5) {
        vec3 sideNormal = normalize(tangentOffset);
        v_sideFacing = (u_rotation * sideNormal).z;
        v_sideLighting = 0.72 + 0.28 * max(v_sideFacing, 0.0);
      }
    } else {
      globePosition += u_location * u_markerHeight;
    }

    vec3 viewPosition = u_rotation * globePosition;
    v_viewPosition = viewPosition;
    gl_Position = vec4(
      viewPosition.x * u_globeScale.x + u_centerOffset.x,
      viewPosition.y * u_globeScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  } else {
    float relativeLongitude = a_mapPosition.x + u_wrapOffset - u_center.x;
    v_viewPosition = vec3(0.0);
    gl_Position = vec4(
      relativeLongitude * u_mapScale.x + u_centerOffset.x,
      (a_mapPosition.y - u_centerMercatorY) * u_mapScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  }

  gl_PointSize = v_markerSize;
}
