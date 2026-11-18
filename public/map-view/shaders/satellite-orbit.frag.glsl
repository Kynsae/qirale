#version 300 es
precision highp float;
precision highp int;

in float v_visible;
in float v_relativeLongitude;
in float v_side;
in float v_pathProgress;
in vec3 v_globeViewPosition;
uniform int u_isGlobe;
uniform vec2 u_globeScale;
uniform vec2 u_centerOffset;
uniform vec2 u_viewportSize;
uniform float u_orbitPhase;
uniform float u_highlightOpacity;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

bool isGlobeFragmentVisible(float orbitViewZ) {
  vec2 clipPosition = (gl_FragCoord.xy / u_viewportSize) * 2.0 - 1.0;
  vec2 globeViewXY = (clipPosition - u_centerOffset) / u_globeScale;
  float projectedRadiusSquared = dot(globeViewXY, globeViewXY);
  bool outsideEarthSilhouette = projectedRadiusSquared > 1.0;
  bool inFrontOfEarth =
    orbitViewZ >= sqrt(max(0.0, 1.0 - projectedRadiusSquared)) - 0.00001;
  return outsideEarthSilhouette || inFrontOfEarth;
}

void main() {
  if (
    v_visible < 0.5 ||
    abs(v_relativeLongitude) > PI + 0.000001 ||
    (u_isGlobe == 1 && !isGlobeFragmentVisible(v_globeViewPosition.z))
  ) discard;
  float edgeWidth = max(fwidth(v_side), 0.0001);
  float edgeAlpha = 1.0 - smoothstep(1.0 - edgeWidth, 1.0, abs(v_side));
  float forwardDistance = fract(v_pathProgress - u_orbitPhase + 1.0);
  float backwardDistance = fract(u_orbitPhase - v_pathProgress + 1.0);
  float sharpLeadingGlow = 1.0 - step(0.01, forwardDistance);
  float diffuseTrailingGlow = exp(-backwardDistance * 14.0) * 0.55;
  float glow = max(sharpLeadingGlow, diffuseTrailingGlow) * u_highlightOpacity;
  vec3 orbitColor = mix(vec3(0.25, 0.72, 1.0), vec3(1.0), glow);
  outColor = vec4(orbitColor, (0.82 + glow * 0.1) * edgeAlpha);
}
