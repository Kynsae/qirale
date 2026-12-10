#version 300 es
precision highp float;
precision highp int;

in vec2 a_mapPosition;
uniform vec2 u_center;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
out vec2 v_mapPosition;

void main() {
  float longitude = a_mapPosition.x + u_wrapOffset;
  v_mapPosition = vec2(longitude, a_mapPosition.y);
  gl_Position = vec4(
    (longitude - u_center.x) * u_mapScale.x + u_centerOffset.x,
    (a_mapPosition.y - u_centerMercatorY) * u_mapScale.y + u_centerOffset.y,
    0.0,
    1.0
  );
}
