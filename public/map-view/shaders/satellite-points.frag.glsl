#version 300 es
precision highp float;

flat in float v_visible;
in float v_relativeLongitude;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (v_visible < 0.5 || abs(v_relativeLongitude) > PI + 0.000001) discard;

  float radius = length(gl_PointCoord * 2.0 - 1.0);
  if (radius > 1.0) discard;

  float alpha = 1.0 - smoothstep(0.76, 1.0, radius);
  outColor = vec4(0.27, 0.93, 0.82, alpha * 0.72);
}
