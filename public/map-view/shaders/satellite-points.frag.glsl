#version 300 es
precision highp float;

flat in float v_visible;
in float v_relativeLongitude;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (v_visible < 0.5 || abs(v_relativeLongitude) > PI + 0.000001) discard;

  float radius = length(gl_PointCoord * 2.0 - 1.0);
  float edgeWidth = max(0.5 * fwidth(radius), 0.0001);
  float alpha = 1.0 - smoothstep(1.0 - edgeWidth, 1.0 + edgeWidth, radius);
  outColor = vec4(0.8, 0.8, 0.8, alpha * 0.72);
}
