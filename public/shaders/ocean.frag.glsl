#version 300 es
precision highp float;
precision highp int;

in vec2 v_position;
uniform int u_mode;
uniform vec2 u_globeScale;
uniform vec4 u_oceanColor;
out vec4 outColor;

void main() {
  if (u_mode != 0) {
    outColor = u_oceanColor;
    return;
  }

  vec2 spherePosition = v_position / u_globeScale;
  float radiusSquared = dot(spherePosition, spherePosition);
  if (radiusSquared > 1.0) discard;
  float facing = sqrt(max(0.0, 1.0 - radiusSquared));
  float shade = 0.92 + facing * 0.08;
  vec3 ocean = u_oceanColor.rgb * shade;
  outColor = vec4(ocean, 1.0);
}
