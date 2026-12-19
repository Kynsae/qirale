#version 300 es
precision highp float;

in vec2 v_globePosition;
uniform float u_strokeWidth;
uniform float u_dayNightEnabled;
uniform vec3 u_sunDirection;
out vec4 outColor;

void main() {
  float radius = length(v_globePosition);
  float strokeDistance = abs(radius - 1.0);
  // Break up visible bands from 8-bit canvas color quantization.
  float dither = fract(
    52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))
  ) - 0.5;
  float strokeCoverage = 1.0 - smoothstep(
    u_strokeWidth * 0.5 - fwidth(radius),
    u_strokeWidth * 0.5 + fwidth(radius),
    strokeDistance
  );
  float blurWidth = max(u_strokeWidth * 5.5, fwidth(radius));
  float softHalo = 0.3 * exp(-pow(strokeDistance / blurWidth, 2.0));
  float outlineCoverage = max(strokeCoverage, softHalo);

  if (radius > 1.0 && outlineCoverage <= 0.1) discard;

  vec3 surfaceNormal = vec3(v_globePosition, sqrt(max(0.0, 1.0 - radius * radius)));
  vec3 sunDirection = normalize(u_sunDirection);
  float sunAltitude = dot(surfaceNormal, sunDirection);
  float daylight = smoothstep(-0.12, 0.05, sunAltitude);
  float cycleOpacity = mix(0.045, 0.21, daylight);
  float surfaceOpacity = mix(0.21, cycleOpacity, u_dayNightEnabled);
  float sunDistance = length(surfaceNormal - sunDirection);
  float gradientRadius = mix(radius, sunDistance, u_dayNightEnabled);
  float centerOpacity = mix(0.0, surfaceOpacity, u_dayNightEnabled);
  vec4 fillColor = mix(
    vec4(1.0, 1.0, 1.0, centerOpacity),
    vec4(1.0, 1.0, 1.0, surfaceOpacity),
    clamp((min(gradientRadius, 1.0) - 0.4) / 0.9 + dither * 0.05, 0.0, 1.0)
  );
  float outlineOpacity = outlineCoverage * 0.7;
  vec4 strokeColor = vec4(0.9, 0.9, 0.9, 1.0);
  outColor = radius > 1.0
    ? vec4(strokeColor.rgb, outlineOpacity)
    : mix(fillColor, strokeColor, outlineOpacity);
}
