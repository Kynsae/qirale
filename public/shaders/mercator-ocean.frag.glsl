#version 300 es
precision highp float;

in vec2 v_mapPosition;
uniform vec3 u_sunDirection;
uniform float u_dayNightEnabled;
out vec4 outColor;

const float MERCATOR_LIMIT = 3.14159265359;

void main() {
  if (abs(v_mapPosition.y) > MERCATOR_LIMIT) discard;

  // Dividing the surface normal by its positive cos(latitude) preserves the horizon test.
  float expY = exp(v_mapPosition.y);
  vec3 horizonDirection = vec3(
    sin(v_mapPosition.x),
    0.5 * (expY - 1.0 / expY),
    cos(v_mapPosition.x)
  );
  float sunAltitude = dot(horizonDirection, u_sunDirection);
  float daylight = step(0.0, sunAltitude);
  float seaOpacity = 0.06 * daylight * u_dayNightEnabled;
  outColor = vec4(vec3(1.0), seaOpacity);
}
