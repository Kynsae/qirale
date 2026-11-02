#version 300 es
precision highp float;
precision highp int;

in vec3 a_spherePosition;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
out float v_frontFacing;

void main() {
  vec3 viewPoint = u_rotation * a_spherePosition;

  v_frontFacing = viewPoint.z;
  gl_Position = vec4(viewPoint.x * u_globeScale.x, viewPoint.y * u_globeScale.y, 0.0, 1.0);
}
