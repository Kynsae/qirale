#version 300 es
precision highp float;
precision highp int;

in vec2 a_position;
uniform vec2 u_globeScale;
out vec2 v_position;

void main() {
  v_position = a_position;
  gl_Position = vec4(a_position * u_globeScale, 0.0, 1.0);
}
