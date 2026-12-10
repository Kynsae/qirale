#version 300 es
precision highp float;
precision highp int;

uniform vec4 u_color;
out vec4 outColor;

void main() {
  outColor = u_color;
}
