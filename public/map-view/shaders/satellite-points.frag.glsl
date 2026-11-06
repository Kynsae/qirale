#version 300 es
precision highp float;

flat in float v_visible;
flat in float v_isSearchResult;
in float v_relativeLongitude;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (v_visible < 0.5 || abs(v_relativeLongitude) > PI + 0.000001) discard;

  float radius = length(gl_PointCoord * 2.0 - 1.0);
  float edgeWidth = max(0.5 * fwidth(radius), 0.0001);
  float alpha = 1.0 - smoothstep(1.0 - edgeWidth, 1.0 + edgeWidth, radius);
  vec3 color = mix(vec3(0.3), vec3(0.8), v_isSearchResult);
  float opacity = mix(0.55, 0.85, v_isSearchResult);
  outColor = vec4(color, alpha * opacity);
}
