#version 300 es
precision highp float;

layout(location = 0) in vec2 a_mapPosition;
layout(location = 1) in vec2 a_lineData;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
out float v_dashPosition;
flat out float v_isSolid;

void main() {
  float relativeLongitude = a_mapPosition.x + u_wrapOffset - u_center.x;
  v_dashPosition = a_lineData.x;
  v_isSolid = a_lineData.y;
  gl_Position = vec4(
    relativeLongitude * u_mapScale.x + u_centerOffset.x,
    (a_mapPosition.y - u_centerMercatorY) * u_mapScale.y + u_centerOffset.y,
    0.0,
    1.0
  );
}
