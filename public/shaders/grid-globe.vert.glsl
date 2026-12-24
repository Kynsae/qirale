#version 300 es
precision highp float;

layout(location = 0) in vec3 a_spherePosition;
layout(location = 1) in vec2 a_lineData;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_centerOffset;
out float v_viewDepth;
out float v_dashPosition;
flat out float v_isSolid;

void main() {
  vec3 viewPoint = u_rotation * a_spherePosition;
  v_viewDepth = viewPoint.z;
  v_dashPosition = a_lineData.x;
  v_isSolid = a_lineData.y;
  gl_Position = vec4(
    viewPoint.x * u_globeScale.x + u_centerOffset.x,
    viewPoint.y * u_globeScale.y + u_centerOffset.y,
    0.0,
    1.0
  );
}
