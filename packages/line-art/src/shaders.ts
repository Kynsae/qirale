/**
 * Provides the value value.
 */
export const LINE_ART_VERTEX_SHADER = `#version 300 es
precision highp float;
const float ANTIALIAS_PADDING = 1.5;
layout(location = 0) in vec3 a_start;
in vec3 a_end;
in vec3 a_normalA;
in vec3 a_normalB;
in float a_creaseAngleDegrees;
in float a_isBoundary;
uniform mat4 u_clipFromModel;
uniform mat3 u_normalFromModel;
uniform vec2 u_viewport;
uniform float u_pixelRatio;
uniform float u_lineWidth;
uniform float u_creaseThresholdDegrees;
uniform float u_visibleOpacity;
uniform float u_occludedOpacity;
flat out float v_visible;
flat out float v_visibleOpacity;
flat out float v_occludedOpacity;
flat out float v_halfWidth;
out float v_alongPixels;
out float v_sidePixels;
out float v_segmentLength;
out float v_modelY;

void main() {
  vec4 startClip = u_clipFromModel * vec4(a_start, 1.0);
  vec4 endClip = u_clipFromModel * vec4(a_end, 1.0);
  vec2 startNdc = startClip.xy / startClip.w;
  vec2 endNdc = endClip.xy / endClip.w;
  vec2 deltaPixels = (endNdc - startNdc) * u_viewport * 0.5;
  float segmentLength = max(length(deltaPixels), 0.001);
  vec2 tangentPixels = deltaPixels / segmentLength;
  vec2 perpendicularPixels = vec2(-tangentPixels.y, tangentPixels.x);

  vec3 normalViewA = normalize(u_normalFromModel * a_normalA);
  vec3 normalViewB = normalize(u_normalFromModel * a_normalB);
  float facingProduct = normalViewA.z * normalViewB.z;
  bool silhouette = facingProduct < 0.0 ||
    (abs(facingProduct) < 0.000001 && abs(normalViewA.z - normalViewB.z) > 0.001);
  bool contour = a_isBoundary > 0.5 || silhouette;
  float creaseVisible = step(u_creaseThresholdDegrees, a_creaseAngleDegrees);
  v_visible = contour ? 1.0 : creaseVisible;

  float halfWidth = u_lineWidth * u_pixelRatio * 0.5;
  float strokeExtent = halfWidth + ANTIALIAS_PADDING;
  float along = (gl_VertexID == 1 || gl_VertexID == 3) ? 1.0 : 0.0;
  float side = gl_VertexID < 2 ? -1.0 : 1.0;
  vec4 clipPosition = mix(startClip, endClip, along);
  float capLength = strokeExtent;
  vec2 capExtension = tangentPixels * (along == 0.0 ? -capLength : capLength);
  vec2 strokeOffset =
    (capExtension + perpendicularPixels * side * strokeExtent) * 2.0 / u_viewport;
  clipPosition.xy = (mix(startNdc, endNdc, along) + strokeOffset) * clipPosition.w;
  gl_Position = clipPosition;

  v_visibleOpacity = u_visibleOpacity;
  v_occludedOpacity = u_occludedOpacity;
  v_halfWidth = halfWidth;
  v_alongPixels = along * segmentLength + (along == 0.0 ? -strokeExtent : strokeExtent);
  v_sidePixels = side * strokeExtent;
  v_segmentLength = segmentLength;
  v_modelY = mix(a_start.y, a_end.y, along);
}`;

/**
 * Provides the value value.
 */
export const LINE_ART_FRAGMENT_SHADER = `#version 300 es
precision highp float;
flat in float v_visible;
flat in float v_visibleOpacity;
flat in float v_occludedOpacity;
flat in float v_halfWidth;
in float v_alongPixels;
in float v_sidePixels;
in float v_segmentLength;
in float v_modelY;
out vec4 outColor;
uniform sampler2D u_depthTexture;
uniform vec2 u_viewport;
uniform vec3 u_lineColor;
uniform vec3 u_reveal;
uniform bool u_maxCoverage;
const float OCCLUSION_FADE_START = 0.000005;
const float OCCLUSION_FADE_END = 0.00008;

void main() {
  if (v_visible < 0.001) discard;
  float sceneDepth = texture(u_depthTexture, gl_FragCoord.xy / u_viewport).r;
  float depthDelta = gl_FragCoord.z - sceneDepth;
  float occlusion = smoothstep(OCCLUSION_FADE_START, OCCLUSION_FADE_END, depthDelta);
  float opacity = mix(v_visibleOpacity, v_occludedOpacity, occlusion);

  float endDistance = max(-v_alongPixels, v_alongPixels - (v_segmentLength + v_halfWidth));
  float distanceToStroke = max(abs(v_sidePixels) - v_halfWidth, endDistance);
  float antialias = max(fwidth(distanceToStroke), 1.0);
  float coverage = 1.0 - smoothstep(-antialias, antialias, distanceToStroke);
  float height = clamp((v_modelY - u_reveal.x) / max(u_reveal.y - u_reveal.x, 0.000001), 0.0, 1.0);
  float reveal = u_reveal.z >= 1.0 ? 1.0 :
    (u_reveal.z <= 0.0 ? 0.0 : 1.0 - smoothstep(u_reveal.z * 1.2 - 0.2, u_reveal.z * 1.2, height));
  float alpha = coverage * v_visible * opacity * reveal;
  outColor = vec4(u_maxCoverage ? u_lineColor * alpha : u_lineColor, alpha);
}`;
