#version 300 es
precision highp float;

in float v_visible;
in float v_relativeLongitude;
in float v_side;
in float v_pathProgress;
uniform float u_orbitPhase;
uniform float u_highlightOpacity;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (v_visible < 0.5 || abs(v_relativeLongitude) > PI + 0.000001) discard;
  float edgeWidth = max(fwidth(v_side), 0.0001);
  float edgeAlpha = 1.0 - smoothstep(1.0 - edgeWidth, 1.0, abs(v_side));
  float forwardDistance = fract(v_pathProgress - u_orbitPhase + 1.0);
  float backwardDistance = fract(u_orbitPhase - v_pathProgress + 1.0);
  float sharpLeadingGlow = 1.0 - smoothstep(0.006, 0.014, forwardDistance);
  float diffuseTrailingGlow = exp(-backwardDistance * 14.0) * 0.55;
  float glow = max(sharpLeadingGlow, diffuseTrailingGlow) * u_highlightOpacity;
  vec3 orbitColor = mix(vec3(0.25, 0.72, 1.0), vec3(1.0), glow * 0.9);
  outColor = vec4(orbitColor, (0.82 + glow * 0.1) * edgeAlpha);
}
