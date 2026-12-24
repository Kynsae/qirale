#version 300 es
precision highp float;

in float v_viewDepth;
in float v_dashPosition;
flat in float v_isSolid;
uniform vec4 u_color;
uniform float u_dashPeriod;
out vec4 outColor;

void main() {
  if (v_viewDepth < 0.0) discard;
  if (v_isSolid < 0.5 && mod(v_dashPosition, u_dashPeriod) > u_dashPeriod * 0.65) discard;
  outColor = u_color;
}
