#version 300 es
precision highp float;

in vec2 a_position;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_mapCenter;
out vec2 v_mapPosition;

void main() {
  v_mapPosition = (a_position - u_centerOffset) / u_mapScale + u_mapCenter;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
