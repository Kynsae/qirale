#version 300 es
precision highp float;
precision highp int;

in vec2 v_mapPosition;
uniform vec4 u_color;
uniform vec3 u_sunDirection;
uniform float u_dayNightEnabled;
out vec4 outColor;

const float HALF_PI = 1.57079632679;

void main() {
  float latitude = 2.0 * atan(exp(v_mapPosition.y)) - HALF_PI;
  float cosLatitude = cos(latitude);
  vec3 surfaceNormal = vec3(
    cosLatitude * sin(v_mapPosition.x),
    sin(latitude),
    cosLatitude * cos(v_mapPosition.x)
  );

  float sunAltitude = dot(normalize(surfaceNormal), normalize(u_sunDirection));
  float daylight = step(0.0, sunAltitude);
  float cycleBrightness = mix(0.94, 1.08, daylight);
  float brightness = mix(1.0, cycleBrightness, u_dayNightEnabled);
  outColor = vec4(u_color.rgb * brightness, u_color.a);
}
