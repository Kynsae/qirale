#version 300 es
precision highp float;
precision highp int;

in float v_frontFacing;
in vec3 v_spherePosition;
uniform vec4 u_color;
uniform vec3 u_sunDirection;
uniform float u_dayNightEnabled;
out vec4 outColor;

void main() {
  if (v_frontFacing < 0.0) discard;

  float sunAltitude = dot(normalize(v_spherePosition), normalize(u_sunDirection));
  float daylight = smoothstep(-0.12, 0.05, sunAltitude);
  float cycleBrightness = mix(0.82, 1.55, daylight);
  float brightness = mix(1.0, cycleBrightness, u_dayNightEnabled);
  outColor = vec4(u_color.rgb * brightness, u_color.a);
}
