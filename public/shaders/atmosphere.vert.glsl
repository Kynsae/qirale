#version 300 es
precision highp float;

in vec2 a_position;
uniform vec2 u_globeScale;
uniform vec2 u_centerOffset;
uniform float u_edgeExtent;
out vec2 v_globePosition;

void main() {
  v_globePosition = a_position * u_edgeExtent;
  gl_Position = vec4(v_globePosition * u_globeScale + u_centerOffset, 0.0, 1.0);
}
