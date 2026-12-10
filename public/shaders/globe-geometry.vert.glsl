#version 300 es
precision highp float;
precision highp int;

in vec3 a_spherePosition;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_centerOffset;
out float v_frontFacing;
out vec3 v_spherePosition;

void main() {
  vec3 viewPoint = u_rotation * a_spherePosition;

  v_frontFacing = viewPoint.z;
  v_spherePosition = a_spherePosition;
  gl_Position = vec4(
    viewPoint.x * u_globeScale.x + u_centerOffset.x,
    viewPoint.y * u_globeScale.y + u_centerOffset.y,
    0.0,
    1.0
  );
}
