#version 300 es
precision highp float;
in float v_alongPixels;
in float v_sidePixels;
in float v_segmentLength;
in float v_revealPosition;
flat in float v_halfWidth;
flat in float v_opacity;
out vec4 outColor;
uniform sampler2D u_depthTexture;
uniform vec2 u_viewport;
uniform float u_occlusionOpacity;
uniform float u_revealProgress;

void main() {
  float sceneDepth = texture(u_depthTexture, gl_FragCoord.xy / u_viewport).r;
  float visibility = gl_FragCoord.z - sceneDepth > 0.000005 ? 1.0 - u_occlusionOpacity : 1.0;
  float endDistance = max(-v_alongPixels, v_alongPixels - (v_segmentLength + v_halfWidth));
  float distanceToStroke = max(abs(v_sidePixels) - v_halfWidth, endDistance);
  float antialias = max(fwidth(distanceToStroke) * 2.0, 1.0);
  float coverage = 1.0 - smoothstep(-antialias, antialias, distanceToStroke);
  float reveal = u_revealProgress >= 1.0 ? 1.0 :
    (u_revealProgress <= 0.0 ? 0.0 :
      1.0 - smoothstep(u_revealProgress * 1.1 - 0.1, u_revealProgress * 1.1, v_revealPosition));
  float alpha = coverage * 0.6 * visibility * reveal * v_opacity;
  outColor = vec4(vec3(0.52) * alpha, alpha);
}
