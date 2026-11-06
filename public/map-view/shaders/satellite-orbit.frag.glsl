#version 300 es
precision highp float;

in float v_visible;
in float v_relativeLongitude;
in float v_side;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (v_visible < 0.5 || abs(v_relativeLongitude) > PI + 0.000001) discard;
  float edgeWidth = max(fwidth(v_side), 0.0001);
  float edgeAlpha = 1.0 - smoothstep(1.0 - edgeWidth, 1.0, abs(v_side));
  outColor = vec4(0.25, 0.72, 1.0, 0.82 * edgeAlpha);
}
