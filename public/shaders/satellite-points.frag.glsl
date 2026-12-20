#version 300 es
precision highp float;

flat in float v_visible;
flat in float v_isHovered;
flat in float v_pointSize;
flat in float v_renderedSize;
flat in float v_opacity;
flat in vec3 v_color;
uniform float u_hoverRingGap;
uniform float u_hoverRingWidth;
out vec4 outColor;

void main() {
  if (v_visible < 0.5) discard;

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
  float opacity = max(pointAlpha * v_opacity, ringAlpha);
  vec3 color = ringAlpha > pointAlpha * v_opacity ? vec3(1.0) : v_color;
  outColor = vec4(color, opacity);
}
