#version 300 es
precision highp float;
precision highp int;

in vec2 a_mapPosition;
uniform vec2 u_center;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
out float v_relativeLongitude;

void main() {
  float relativeLongitude = a_mapPosition.x + u_wrapOffset - u_center.x;
  v_relativeLongitude = relativeLongitude;
  gl_Position = vec4(
    relativeLongitude * u_mapScale.x + u_centerOffset.x,
    (a_mapPosition.y - u_centerMercatorY) * u_mapScale.y + u_centerOffset.y,
    0.0,
    1.0
  );
}
