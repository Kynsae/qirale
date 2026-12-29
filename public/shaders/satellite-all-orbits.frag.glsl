#version 300 es
precision highp float;
precision highp int;

in vec3 v_globeViewPosition;
flat in vec3 v_satelliteColor;
flat in float v_satelliteVisible;
flat in uint v_catalogIndex;
flat in float v_orbitReveal;

uniform int u_isGlobe;
uniform int u_colorizeEnabled;
uniform int u_previousSelectedCatalogIndex;
uniform int u_selectedCatalogIndex;
uniform float u_selectionTransition;
uniform vec2 u_globeScale;
uniform vec2 u_centerOffset;
uniform vec2 u_viewportSize;

out vec4 outColor;

bool isGlobeFragmentVisible(float orbitViewZ) {
  vec2 clipPosition = (gl_FragCoord.xy / u_viewportSize) * 2.0 - 1.0;
  vec2 globeViewXY = (clipPosition - u_centerOffset) / u_globeScale;
  float projectedRadiusSquared = dot(globeViewXY, globeViewXY);
  bool outsideEarthSilhouette = projectedRadiusSquared > 1.0;
  bool inFrontOfEarth =
    orbitViewZ >= sqrt(max(0.0, 1.0 - projectedRadiusSquared)) - 0.00001;
  return outsideEarthSilhouette || inFrontOfEarth;
}

float orbitOpacityForSelection(uint catalogIndex, int selectedCatalogIndex) {
  if (selectedCatalogIndex < 0 || catalogIndex == uint(selectedCatalogIndex)) return 0.09;
  return 0.01;
}

void main() {
  if (v_satelliteVisible < 0.5) discard;
  if (u_isGlobe == 1 && !isGlobeFragmentVisible(v_globeViewPosition.z)) discard;
  vec3 orbitColor = u_colorizeEnabled == 1 ? v_satelliteColor : vec3(0.25, 0.72, 1.0);
  float previousOpacity =
    orbitOpacityForSelection(v_catalogIndex, u_previousSelectedCatalogIndex);
  float selectedOpacity =
    orbitOpacityForSelection(v_catalogIndex, u_selectedCatalogIndex);
  float orbitOpacity = mix(previousOpacity, selectedOpacity, u_selectionTransition);
  outColor = vec4(orbitColor, orbitOpacity * v_orbitReveal);
}
