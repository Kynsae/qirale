#version 300 es
precision highp float;
precision highp int;

in float v_frontFacing;
uniform vec4 u_color;
out vec4 outColor;

void main() {
  if (v_frontFacing < 0.0) discard;
  outColor = u_color;
}
