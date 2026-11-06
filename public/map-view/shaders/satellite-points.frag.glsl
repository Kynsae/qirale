#version 300 es
precision highp float;

flat in float v_visible;
flat in float v_isSearchResult;
flat in float v_isHovered;
flat in float v_pointSize;
flat in float v_renderedSize;
in float v_relativeLongitude;
uniform float u_hoverRingGap;
uniform float u_hoverRingWidth;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (v_visible < 0.5 || abs(v_relativeLongitude) > PI + 0.000001) discard;

  float radiusInPixels = length(gl_PointCoord * 2.0 - 1.0) * v_renderedSize * 0.5;
  float edgeWidth = max(0.5 * fwidth(radiusInPixels), 0.25);
  float pointRadius = v_pointSize * 0.5;
  float pointAlpha =
    1.0 - smoothstep(pointRadius - edgeWidth, pointRadius + edgeWidth, radiusInPixels);
  float ringCenter = pointRadius + u_hoverRingGap + u_hoverRingWidth * 0.5;
  float ringDistance = abs(radiusInPixels - ringCenter);
  float ringAlpha = v_isHovered *
    (1.0 - smoothstep(u_hoverRingWidth * 0.5 - edgeWidth,
                      u_hoverRingWidth * 0.5 + edgeWidth,
                      ringDistance));
  vec3 color = mix(vec3(0.3), vec3(0.8), v_isSearchResult);
  color = mix(color, vec3(1.0), ringAlpha);
  float opacity = mix(mix(0.55, 0.85, v_isSearchResult), 1.0, v_isHovered);
  outColor = vec4(color, max(pointAlpha, ringAlpha) * opacity);
}
