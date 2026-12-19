#version 300 es
precision highp float;
precision highp int;

in vec2 v_mapPosition;
uniform vec4 u_color;
uniform vec3 u_sunDirection;
uniform float u_dayNightEnabled;
out vec4 outColor;

void main() {
  // Dividing the surface normal by its positive cos(latitude) preserves the horizon test.
  float expY = exp(v_mapPosition.y);
  vec3 horizonDirection = vec3(
    sin(v_mapPosition.x),
    0.5 * (expY - 1.0 / expY),
    cos(v_mapPosition.x)
  );

  float sunAltitude = dot(horizonDirection, u_sunDirection);
  float daylight = step(0.0, sunAltitude);
  float cycleBrightness = mix(0.94, 1.08, daylight);
  float brightness = mix(1.0, cycleBrightness, u_dayNightEnabled);
  outColor = vec4(u_color.rgb * brightness, u_color.a);
}
