#version 300 es
precision highp float;
precision highp int;

in vec2 v_position;
uniform vec4 u_oceanColor;
out vec4 outColor;

void main() {
  float radiusSquared = dot(v_position, v_position);
  if (radiusSquared > 1.0) discard;
  float facing = sqrt(max(0.0, 1.0 - radiusSquared));
  float shade = 0.92 + facing * 0.08;
  vec3 ocean = u_oceanColor.rgb * shade;
  outColor = vec4(ocean, 1.0);
}
